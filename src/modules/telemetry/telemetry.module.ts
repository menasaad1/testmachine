import { Module } from "@nestjs/common";
import { ConnectivityEvaluatorService } from "./connectivity-evaluator.service";
import { TelemetryService } from "./telemetry.service";
import { WorkerSubscriberService } from "./worker-subscriber.service";

@Module({
  providers: [TelemetryService, WorkerSubscriberService, ConnectivityEvaluatorService],
  exports: [TelemetryService, WorkerSubscriberService, ConnectivityEvaluatorService]
})
export class TelemetryModule {}
