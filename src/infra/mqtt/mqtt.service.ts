import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import mqtt, { MqttClient } from "mqtt";
import { env } from "@/config/env";

@Injectable()
export class MqttService implements OnModuleDestroy {
  private readonly logger = new Logger(MqttService.name);
  private commandClient?: MqttClient;
  private ingestClient?: MqttClient;
  private v1WarningLogged = false;

  getCommandClient(): MqttClient {
    if (!this.commandClient) {
      this.commandClient = mqtt.connect(env.MQTT_URL, {
        username: env.MQTT_COMMAND_USERNAME,
        password: env.MQTT_COMMAND_PASSWORD,
        clientId: env.MQTT_CLIENT_ID_API,
        reconnectPeriod: 5000
      });
      this.commandClient.on("connect", () => this.logger.log("MQTT command client connected"));
      this.commandClient.on("error", (error) => this.logger.error(error.message));
    }
    return this.commandClient;
  }

  getIngestClient(clientId = env.MQTT_CLIENT_ID_WORKER): MqttClient {
    if (!this.ingestClient) {
      this.ingestClient = mqtt.connect(env.MQTT_URL, {
        username: env.MQTT_INGEST_USERNAME,
        password: env.MQTT_INGEST_PASSWORD,
        clientId,
        reconnectPeriod: 5000
      });
      this.ingestClient.on("connect", () => this.logger.log("MQTT ingest client connected"));
      this.ingestClient.on("error", (error) => this.logger.error(error.message));
    }
    return this.ingestClient;
  }

  publishCommand(machineId: string, payload: unknown): Promise<void> {
    const topics = [`v2/machines/${machineId}/cmd`];
    if (env.MQTT_V1_CMD_ENABLED) {
      topics.push(`v1/machines/${machineId}/cmd`);
      if (!this.v1WarningLogged) {
        this.logger.warn(
          "MQTT_V1_CMD_ENABLED=true, publishing commands to legacy v1 topic is still active"
        );
        this.v1WarningLogged = true;
      }
    }
    const client = this.getCommandClient();
    return new Promise((resolve, reject) => {
      let index = 0;
      const publishNext = () => {
        if (index >= topics.length) {
          resolve();
          return;
        }
        client.publish(topics[index], JSON.stringify(payload), { qos: 1 }, (error?: Error) => {
          if (error) {
            reject(error);
            return;
          }
          index++;
          publishNext();
        });
      };
      publishNext();
    });
  }

  async checkConnectivity(timeoutMs = 4000): Promise<boolean> {
    const healthClient = mqtt.connect(env.MQTT_URL, {
      username: env.MQTT_COMMAND_USERNAME,
      password: env.MQTT_COMMAND_PASSWORD,
      clientId: `${env.MQTT_CLIENT_ID_API}_ready_${Date.now()}`,
      reconnectPeriod: 0,
      connectTimeout: timeoutMs,
      clean: true
    });

    return new Promise<boolean>((resolve) => {
      let resolved = false;

      const finalize = (isConnected: boolean) => {
        if (resolved) {
          return;
        }
        resolved = true;
        healthClient.end(true);
        resolve(isConnected);
      };

      const timer = setTimeout(() => finalize(false), timeoutMs + 500);

      healthClient.once("connect", () => {
        clearTimeout(timer);
        finalize(true);
      });

      healthClient.once("error", () => {
        clearTimeout(timer);
        finalize(false);
      });

      healthClient.once("close", () => {
        clearTimeout(timer);
        finalize(false);
      });
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.commandClient) {
      this.commandClient.end(true);
    }
    if (this.ingestClient) {
      this.ingestClient.end(true);
    }
  }
}
