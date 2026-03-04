import { Injectable, Logger } from "@nestjs/common";
import { Prisma, Role } from "@prisma/client";
import { env } from "@/config/env";
import { PrismaService } from "@/infra/prisma/prisma.service";
import { telemetryPayloadSchema } from "./telemetry.schema";

type TopicSchemaVersion = "v1" | "v2";

type AckCommandStatus = "ACKED" | "FAILED" | "EXPIRED";

@Injectable()
export class TelemetryService {
  private readonly logger = new Logger(TelemetryService.name);

  constructor(private readonly prisma: PrismaService) {}

  async ingest(
    machineTopicKey: string,
    topicSchemaVersion: TopicSchemaVersion,
    payloadRaw: string,
    qos = 1
  ): Promise<void> {
    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(payloadRaw);
    } catch {
      this.logger.warn(`invalid_json machine_key=${machineTopicKey}`);
      return;
    }

    const parsed = telemetryPayloadSchema.safeParse(parsedRaw);
    if (!parsed.success) {
      this.logger.warn(`invalid_schema machine_key=${machineTopicKey}`);
      return;
    }

    const payload = parsed.data;
    const schemaVersion = payload.schema_ver ?? topicSchemaVersion;
    if (schemaVersion === "v1" && Date.now() > Date.parse(env.TELEMETRY_V1_GRACE_UNTIL)) {
      this.logger.warn(`v1_rejected machine_key=${machineTopicKey}`);
      return;
    }

    const eventTs = this.normalizeEventTs(payload.event_ts);

    await this.prisma.$transaction(
      async (tx) => {
        const machine = await this.findMachine(tx, machineTopicKey);
        if (!machine) {
          this.logger.warn(`machine_not_found machine_key=${machineTopicKey}`);
          return;
        }

        try {
          await tx.machineTelemetryEvent.create({
            data: {
              machineId: machine.id,
              eventId: payload.event_id,
              eventTs,
              eventType: payload.event_type,
              schemaVersion,
              seq: payload.seq ?? null,
              qos,
              payload: parsedRaw as Prisma.InputJsonValue
            }
          });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            this.logger.debug(`duplicate_event machine=${machine.id} event=${payload.event_id}`);
            return;
          }
          throw error;
        }

        await tx.machine.update({
          where: { id: machine.id },
          data: {
            lastSeenAt: eventTs,
            lastHeartbeatAt: eventTs,
            status: "online",
            connectionState: "online",
            batteryMv: payload.battery_mv ?? undefined,
            batteryPct: payload.battery_pct ?? undefined,
            stockCurrent: payload.stock_current ?? undefined,
            firmwareVersion: payload.fw_version ?? undefined
          }
        });

        if (machine.connectionState !== "online") {
          await tx.machineConnectivityEvent.create({
            data: {
              machineId: machine.id,
              fromState: machine.connectionState,
              toState: "online",
              reason: "telemetry_ingest",
              occurredAt: eventTs
            }
          });
        }

        const gpsLat = payload.gps?.lat;
        const gpsLon = payload.gps?.lon;
        const gpsFixAt = payload.gps?.fix_ts ? new Date(payload.gps.fix_ts) : eventTs;
        const mapsUrl =
          typeof gpsLat === "number" && typeof gpsLon === "number"
            ? this.buildMapsUrl(gpsLat, gpsLon)
            : undefined;

        const snapshot = await tx.machineStateSnapshot.findUnique({
          where: { machineId: machine.id }
        });
        if (!snapshot || snapshot.lastEventTs.getTime() <= eventTs.getTime()) {
          await tx.machineStateSnapshot.upsert({
            where: { machineId: machine.id },
            create: {
              machineId: machine.id,
              online: true,
              connectionState: "online",
              batteryMv: payload.battery_mv ?? null,
              batteryPct: payload.battery_pct ?? null,
              rssi: payload.rssi ?? null,
              stockCurrent: payload.stock_current ?? null,
              counterTotal: payload.dispense_counter_total ?? null,
              counterSession: payload.dispense_counter_session ?? null,
              screenAwake: payload.screen_awake ?? null,
              proximityActive: payload.proximity_active ?? null,
              gpsLat: typeof gpsLat === "number" ? gpsLat : null,
              gpsLon: typeof gpsLon === "number" ? gpsLon : null,
              gpsAccuracyM: payload.gps?.accuracy_m ?? null,
              gpsFixAt: typeof gpsLat === "number" && typeof gpsLon === "number" ? gpsFixAt : null,
              mapsUrl: mapsUrl ?? null,
              heartbeatIntervalSec: machine.heartbeatIntervalSec,
              connectionScore: this.connectionScore(payload.rssi),
              lastEventTs: eventTs
            },
            update: {
              online: true,
              connectionState: "online",
              batteryMv: payload.battery_mv ?? undefined,
              batteryPct: payload.battery_pct ?? undefined,
              rssi: payload.rssi ?? undefined,
              stockCurrent: payload.stock_current ?? undefined,
              counterTotal: payload.dispense_counter_total ?? undefined,
              counterSession: payload.dispense_counter_session ?? undefined,
              screenAwake: payload.screen_awake ?? undefined,
              proximityActive: payload.proximity_active ?? undefined,
              gpsLat: typeof gpsLat === "number" ? gpsLat : undefined,
              gpsLon: typeof gpsLon === "number" ? gpsLon : undefined,
              gpsAccuracyM: payload.gps?.accuracy_m ?? undefined,
              gpsFixAt:
                typeof gpsLat === "number" && typeof gpsLon === "number" ? gpsFixAt : undefined,
              mapsUrl: mapsUrl,
              heartbeatIntervalSec: machine.heartbeatIntervalSec,
              connectionScore: this.connectionScore(payload.rssi),
              lastEventTs: eventTs
            }
          });
        }

        if (typeof gpsLat === "number" && typeof gpsLon === "number") {
          await tx.machineLocationHistory.create({
            data: {
              machineId: machine.id,
              eventTs: gpsFixAt,
              lat: gpsLat,
              lon: gpsLon,
              accuracyM: payload.gps?.accuracy_m ?? null,
              source: payload.event_type
            }
          });
        }

        const cmdId = payload.cmd_ack?.cmd_id ?? payload.cmd_id;
        if (payload.event_type === "CMD_ACK" && cmdId) {
          const command = await tx.machineCommand.findFirst({
            where: {
              id: cmdId,
              machineId: machine.id,
              status: "QUEUED"
            }
          });

          if (!command) {
            return;
          }

          const mapped = this.mapAckStatus(payload.cmd_ack?.status);
          await tx.machineCommand.update({
            where: { id: command.id },
            data: {
              status: mapped.next,
              ackedAt: new Date(),
              ackStatus: mapped.raw,
              ackPayload: parsedRaw as Prisma.InputJsonValue
            }
          });

          await this.applyRefillAckSideEffects(tx, machine.id, command, mapped.next);
        }
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable
      }
    );
  }

  async ingestStatus(
    machineTopicKey: string,
    topicSchemaVersion: TopicSchemaVersion,
    payloadRaw: string,
    _qos = 1
  ): Promise<void> {
    if (topicSchemaVersion === "v1" && Date.now() > Date.parse(env.TELEMETRY_V1_GRACE_UNTIL)) {
      this.logger.warn(`v1_status_rejected machine_key=${machineTopicKey}`);
      return;
    }

    let payload: { status?: string } | null = null;
    try {
      payload = JSON.parse(payloadRaw) as { status?: string };
    } catch {
      this.logger.warn(`invalid_status_json machine_key=${machineTopicKey}`);
      return;
    }

    const normalizedStatus = (payload.status ?? "").toLowerCase();
    if (normalizedStatus !== "online" && normalizedStatus !== "sleep" && normalizedStatus !== "offline") {
      this.logger.warn(`invalid_status_payload machine_key=${machineTopicKey}`);
      return;
    }

    const nextConnectionState =
      normalizedStatus === "online"
        ? "online"
        : normalizedStatus === "sleep"
          ? "degraded"
          : "offline";
    const now = new Date();

    await this.prisma.$transaction(
      async (tx) => {
        const machine = await this.findMachine(tx, machineTopicKey);
        if (!machine) {
          this.logger.warn(`status_machine_not_found machine_key=${machineTopicKey}`);
          return;
        }

        const nextStatus = machine.status === "maintenance" ? "maintenance" : nextConnectionState === "offline" ? "offline" : "online";

        await tx.machine.update({
          where: { id: machine.id },
          data: {
            connectionState: nextConnectionState,
            status: nextStatus,
            ...(nextConnectionState !== "offline" ? { lastSeenAt: now } : {}),
            ...(nextConnectionState === "online" ? { lastHeartbeatAt: now } : {}),
            ...(nextConnectionState === "offline" ? { lastDisconnectAt: now } : {})
          }
        });

        if (machine.connectionState !== nextConnectionState) {
          await tx.machineConnectivityEvent.create({
            data: {
              machineId: machine.id,
              fromState: machine.connectionState,
              toState: nextConnectionState,
              reason: "status_ingest",
              occurredAt: now
            }
          });
        }

        await tx.machineStateSnapshot.upsert({
          where: { machineId: machine.id },
          create: {
            machineId: machine.id,
            online: nextConnectionState === "online",
            connectionState: nextConnectionState,
            heartbeatIntervalSec: machine.heartbeatIntervalSec,
            connectionScore: this.stateScore(nextConnectionState),
            lastEventTs: now
          },
          update: {
            online: nextConnectionState === "online",
            connectionState: nextConnectionState,
            heartbeatIntervalSec: machine.heartbeatIntervalSec,
            connectionScore: this.stateScore(nextConnectionState),
            lastEventTs: now
          }
        });
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable
      }
    );
  }

  private normalizeEventTs(raw: string | number): Date {
    if (typeof raw === "string") {
      return new Date(raw);
    }
    // v1 payloads can provide boot-relative ms; fallback to ingest timestamp.
    if (raw > 1_000_000_000_000) {
      return new Date(raw);
    }
    return new Date();
  }

  private buildMapsUrl(lat: number, lon: number): string {
    return `https://maps.google.com/?q=${lat},${lon}`;
  }

  private connectionScore(rssi?: number): number | null {
    if (typeof rssi !== "number") {
      return null;
    }
    if (rssi >= -70) {
      return 100;
    }
    if (rssi >= -85) {
      return 75;
    }
    if (rssi >= -100) {
      return 50;
    }
    if (rssi >= -110) {
      return 25;
    }
    return 10;
  }

  private stateScore(connectionState: "online" | "degraded" | "offline"): number {
    if (connectionState === "online") {
      return 100;
    }
    if (connectionState === "degraded") {
      return 60;
    }
    return 20;
  }

  private mapAckStatus(rawStatus: string | undefined): { next: AckCommandStatus; raw: string | null } {
    const normalized = (rawStatus ?? "OK").trim().toUpperCase();
    if (normalized === "EXPIRED") {
      return { next: "EXPIRED", raw: normalized };
    }
    if (normalized === "OK" || normalized === "OTA_APPLYING") {
      return { next: "ACKED", raw: normalized };
    }
    return { next: "FAILED", raw: normalized.length > 0 ? normalized : null };
  }

  private async applyRefillAckSideEffects(
    tx: Prisma.TransactionClient,
    machineId: string,
    command: { cmdType: string; payload: Prisma.JsonValue; issuedByUserId: string },
    nextStatus: AckCommandStatus
  ): Promise<void> {
    if (nextStatus !== "ACKED" || command.cmdType !== "REFILL_SET") {
      return;
    }

    const stockAfter = this.readStockFromPayload(command.payload);
    if (stockAfter === null) {
      return;
    }

    const machine = await tx.machine.findUnique({
      where: { id: machineId },
      select: { stockCurrent: true }
    });

    await tx.machine.update({
      where: { id: machineId },
      data: { stockCurrent: stockAfter }
    });

    const issuer = await tx.user.findUnique({
      where: { id: command.issuedByUserId },
      select: { role: true }
    });

    if (issuer?.role !== Role.sales) {
      return;
    }

    await tx.machineServiceLog.create({
      data: {
        machineId,
        salesUserId: command.issuedByUserId,
        logType: "REFILL",
        stockBefore: machine?.stockCurrent ?? null,
        stockAfter,
        note: "REFILL_ACKED"
      }
    });
  }

  private readStockFromPayload(payload: Prisma.JsonValue): number | null {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return null;
    }

    const stockRaw = (payload as Record<string, unknown>).stock_current;
    if (typeof stockRaw !== "number" || !Number.isFinite(stockRaw)) {
      return null;
    }

    return Math.max(0, Math.floor(stockRaw));
  }

  private findMachine(tx: Prisma.TransactionClient, machineTopicKey: string) {
    return tx.machine.findFirst({
      where: {
        OR: [{ id: machineTopicKey }, { machineCode: machineTopicKey }, { mqttClientId: machineTopicKey }]
      }
    });
  }
}
