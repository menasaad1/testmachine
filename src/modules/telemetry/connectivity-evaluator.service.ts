import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConnectionState, MachineStatus, Prisma } from "@prisma/client";
import { env } from "@/config/env";
import { PrismaService } from "@/infra/prisma/prisma.service";

@Injectable()
export class ConnectivityEvaluatorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConnectivityEvaluatorService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    if (env.APP_ROLE !== "worker") {
      return;
    }
    this.timer = setInterval(
      () => void this.evaluate().catch((error) => this.logger.error(error.message)),
      Math.max(15, env.CONNECTIVITY_EVALUATOR_INTERVAL_SEC) * 1000
    );
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async evaluate(): Promise<void> {
    const now = new Date();
    const batchSize = Math.max(10, env.CONNECTIVITY_EVALUATOR_BATCH_SIZE);
    let cursorId: string | undefined;
    // Cursor batching keeps memory bounded when machine fleet size grows.
    let hasMore = true;
    while (hasMore) {
      const machines = await this.prisma.machine.findMany({
        select: {
          id: true,
          status: true,
          connectionState: true,
          lastHeartbeatAt: true,
          heartbeatIntervalSec: true
        },
        orderBy: {
          id: "asc"
        },
        take: batchSize,
        ...(cursorId
          ? {
              cursor: {
                id: cursorId
              },
              skip: 1
            }
          : {})
      });

      if (machines.length === 0) {
        hasMore = false;
        continue;
      }

      for (const machine of machines) {
        const intervalSec = Math.max(60, machine.heartbeatIntervalSec ?? 300);
        const nextState = this.resolveState(now, machine.lastHeartbeatAt, intervalSec);
        const score = this.stateScore(nextState);
        const online = nextState !== "offline";

        if (nextState === machine.connectionState) {
          await this.prisma.machineStateSnapshot.updateMany({
            where: { machineId: machine.id },
            data: {
              online,
              connectionState: nextState,
              heartbeatIntervalSec: intervalSec,
              connectionScore: score
            }
          });
          continue;
        }

        await this.prisma.$transaction(
          async (tx) => {
            await tx.machine.update({
              where: { id: machine.id },
              data: {
                connectionState: nextState,
                status: this.machineStatus(machine.status, nextState),
                ...(nextState === "offline" ? { lastDisconnectAt: now } : {})
              }
            });

            await tx.machineConnectivityEvent.create({
              data: {
                machineId: machine.id,
                fromState: machine.connectionState,
                toState: nextState,
                reason: "heartbeat_evaluator",
                occurredAt: now
              }
            });

            await tx.machineStateSnapshot.upsert({
              where: { machineId: machine.id },
              create: {
                machineId: machine.id,
                online,
                connectionState: nextState,
                heartbeatIntervalSec: intervalSec,
                connectionScore: score,
                lastEventTs: machine.lastHeartbeatAt ?? now
              },
              update: {
                online,
                connectionState: nextState,
                heartbeatIntervalSec: intervalSec,
                connectionScore: score
              }
            });
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
        );
      }

      cursorId = machines[machines.length - 1]?.id;
      if (machines.length < batchSize) {
        hasMore = false;
      }
    }
  }

  private resolveState(now: Date, lastHeartbeatAt: Date | null, heartbeatIntervalSec: number): ConnectionState {
    if (!lastHeartbeatAt) {
      return "offline";
    }

    const ageSec = Math.max(0, Math.floor((now.getTime() - lastHeartbeatAt.getTime()) / 1000));
    if (ageSec <= heartbeatIntervalSec * 2) {
      return "online";
    }

    const degradedUpper = Math.max(heartbeatIntervalSec * 4, env.MACHINE_OFFLINE_MIN_SEC);
    if (ageSec <= degradedUpper) {
      return "degraded";
    }
    return "offline";
  }

  private stateScore(state: ConnectionState): number {
    if (state === "online") {
      return 100;
    }
    if (state === "degraded") {
      return 60;
    }
    if (state === "offline") {
      return 20;
    }
    return 0;
  }

  private machineStatus(currentStatus: MachineStatus, state: ConnectionState): MachineStatus {
    if (currentStatus === "maintenance") {
      return currentStatus;
    }
    return state === "offline" ? "offline" : "online";
  }
}
