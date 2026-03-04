import { Module } from "@nestjs/common";
import { InternalKeyGuard } from "@/shared/internal-key.guard";
import { InternalController } from "./internal.controller";

@Module({
  controllers: [InternalController],
  providers: [InternalKeyGuard]
})
export class InternalModule {}
