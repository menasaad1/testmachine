import { Injectable, Logger } from "@nestjs/common";
import { env } from "@/config/env";
import { MqttService } from "@/infra/mqtt/mqtt.service";
import { TelemetryService } from "./telemetry.service";

@Injectable()
export class WorkerSubscriberService {
  private readonly logger = new Logger(WorkerSubscriberService.name);
  private started = false;

  constructor(
    private readonly mqttService: MqttService,
    private readonly telemetryService: TelemetryService
  ) {}

  async start(): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;

    const client = this.mqttService.getIngestClient();
    client.on("message", (topic, message, packet) => {
      const extraction = this.extractMachineTopic(topic);
      if (!extraction) {
        return;
      }

      const payload = message.toString("utf-8");
      if (extraction.kind === "status") {
        void this.telemetryService
          .ingestStatus(extraction.machineTopicKey, extraction.schemaVersion, payload, packet.qos)
          .catch((error: Error) => {
            this.logger.error(
              `status_ingest_failed machine_key=${extraction.machineTopicKey} schema=${extraction.schemaVersion} error=${error.message}`
            );
          });
        return;
      }

      void this.telemetryService
        .ingest(extraction.machineTopicKey, extraction.schemaVersion, payload, packet.qos)
        .catch((error: Error) => {
          this.logger.error(
            `ingest_failed machine_key=${extraction.machineTopicKey} schema=${extraction.schemaVersion} error=${error.message}`
          );
        });
    });

    const topics = env.MQTT_V1_INGEST_ENABLED
      ? ["v1/machines/+/telemetry", "v2/machines/+/telemetry", "v2/machines/+/status"]
      : ["v2/machines/+/telemetry", "v2/machines/+/status"];

    if (env.MQTT_V1_INGEST_ENABLED) {
      this.logger.warn(
        "MQTT_V1_INGEST_ENABLED=true, legacy v1 telemetry ingest is still active"
      );
    }

    await new Promise<void>((resolve, reject) => {
      client.subscribe(topics, { qos: 1 }, (error) => {
        if (error) {
          reject(error);
          return;
        }
        this.logger.log(`Subscribed to telemetry topics: ${topics.join(", ")}`);
        resolve();
      });
    });
  }

  private extractMachineTopic(topic: string): {
    machineTopicKey: string;
    schemaVersion: "v1" | "v2";
    kind: "telemetry" | "status";
  } | null {
    const parts = topic.split("/");
    if (parts.length !== 4) {
      return null;
    }
    if ((parts[0] !== "v1" && parts[0] !== "v2") || parts[1] !== "machines") {
      return null;
    }
    if (parts[3] !== "telemetry" && parts[3] !== "status") {
      return null;
    }
    return {
      machineTopicKey: parts[2],
      schemaVersion: parts[0] as "v1" | "v2",
      kind: parts[3] as "telemetry" | "status"
    };
  }
}
