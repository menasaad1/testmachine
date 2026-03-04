import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { WorkerSubscriberService } from "./modules/telemetry/worker-subscriber.service";

async function bootstrapWorker(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["log", "error", "warn"]
  });
  const subscriber = app.get(WorkerSubscriberService);
  await subscriber.start();
  Logger.log("MQTT worker started", "WorkerBootstrap");
}

void bootstrapWorker();

