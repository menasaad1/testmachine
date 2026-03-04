import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { APP_GUARD } from "@nestjs/core";
import { env } from "./config/env";
import { PrismaModule } from "./infra/prisma/prisma.module";
import { RedisModule } from "./infra/redis/redis.module";
import { MqttModule } from "./infra/mqtt/mqtt.module";
import { AuthModule } from "./modules/auth/auth.module";
import { CustomerModule } from "./modules/customer/customer.module";
import { OperationsModule } from "./modules/operations/operations.module";
import { InternalModule } from "./modules/internal/internal.module";
import { TelemetryModule } from "./modules/telemetry/telemetry.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true
    }),
    ThrottlerModule.forRoot([
      {
        ttl: env.RATE_LIMIT_TTL_SEC * 1000,
        limit: env.RATE_LIMIT_LIMIT
      }
    ]),
    JwtModule.register({
      global: true
    }),
    PrismaModule,
    RedisModule,
    MqttModule,
    AuthModule,
    CustomerModule,
    OperationsModule,
    InternalModule,
    TelemetryModule
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard
    }
  ]
})
export class AppModule {}

