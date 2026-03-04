import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { MqttService } from "@/infra/mqtt/mqtt.service";
import { PrismaService } from "@/infra/prisma/prisma.service";
import { RedisService } from "@/infra/redis/redis.service";
import { InternalKeyGuard } from "@/shared/internal-key.guard";

@ApiExcludeController()
@UseGuards(InternalKeyGuard)
@Controller("internal")
export class InternalController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly mqttService: MqttService
  ) {}

  @Get("health")
  health() {
    return {
      status: "ok"
    };
  }

  @Get("ready")
  async ready() {
    let dbReady = false;
    let redisReady = false;
    let mqttReady = false;

    try {
      const dbResult = await this.prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 as ok`;
      dbReady = Array.isArray(dbResult) && dbResult[0]?.ok === 1;
    } catch {
      dbReady = false;
    }

    try {
      const redisResult = await this.redis.client.ping();
      redisReady = redisResult === "PONG";
    } catch {
      redisReady = false;
    }

    try {
      mqttReady = await this.mqttService.checkConnectivity();
    } catch {
      mqttReady = false;
    }

    return {
      status: dbReady && redisReady && mqttReady ? "ok" : "degraded",
      checks: {
        db: dbReady,
        redis: redisReady,
        mqtt: mqttReady
      }
    };
  }
}
