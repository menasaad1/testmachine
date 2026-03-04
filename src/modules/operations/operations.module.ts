import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { OpsPasswordPolicyGuard } from "@/shared/ops-password-policy.guard";
import { EventsController } from "./events.controller";
import { MerchantController } from "./merchant.controller";
import { OperationsService } from "./operations.service";
import { OwnerController } from "./owner.controller";
import { SalesController } from "./sales.controller";

@Module({
  imports: [AuthModule],
  controllers: [OwnerController, SalesController, MerchantController, EventsController],
  providers: [OperationsService, OpsPasswordPolicyGuard]
})
export class OperationsModule {}
