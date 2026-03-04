import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException
} from "@nestjs/common";
import { AppScope, Role } from "@prisma/client";
import { env } from "@/config/env";
import { PrismaService } from "@/infra/prisma/prisma.service";
import { RedisService } from "@/infra/redis/redis.service";
import { ERROR_CODES } from "./constants";

type OpsPolicySnapshot = {
  status: string;
  role: Role;
  mustChangePassword: boolean;
};

@Injectable()
export class OpsPasswordPolicyGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user as
      | { sub?: string; role?: Role; app_scope?: AppScope }
      | undefined;

    if (!user?.sub) {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "Invalid access token"
      });
    }

    if (user.app_scope !== AppScope.ops) {
      return true;
    }

    const dbUser = await this.getPolicySnapshot(user.sub);

    if (!dbUser) {
      throw new UnauthorizedException({
        code: ERROR_CODES.unauthorized,
        message: "User not found"
      });
    }

    if (dbUser.status !== "active") {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "User is disabled"
      });
    }

    if (dbUser.role !== Role.owner && dbUser.role !== Role.sales && dbUser.role !== Role.merchant) {
      throw new ForbiddenException({
        code: ERROR_CODES.authForbiddenRole,
        message: "User is not allowed in operations app"
      });
    }

    if (dbUser.mustChangePassword) {
      throw new ForbiddenException({
        code: ERROR_CODES.authMustChangePassword,
        message: "Password change required before using operations endpoints"
      });
    }

    return true;
  }

  private async getPolicySnapshot(userId: string): Promise<OpsPolicySnapshot | null> {
    const cacheKey = this.policyCacheKey(userId);
    const cached = await this.redis.client.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached) as OpsPolicySnapshot;
      } catch {
        await this.redis.client.del(cacheKey);
      }
    }

    const dbUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        role: true,
        mustChangePassword: true
      }
    });
    if (!dbUser) {
      return null;
    }

    await this.redis.client.set(
      cacheKey,
      JSON.stringify({
        status: dbUser.status,
        role: dbUser.role,
        mustChangePassword: dbUser.mustChangePassword
      }),
      "EX",
      Math.max(30, env.OPS_POLICY_CACHE_TTL_SEC)
    );

    return dbUser;
  }

  private policyCacheKey(userId: string): string {
    return `ops:policy:${userId}`;
  }
}
