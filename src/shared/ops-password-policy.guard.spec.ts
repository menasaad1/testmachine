jest.mock("@/config/env", () => ({
  env: {
    OPS_POLICY_CACHE_TTL_SEC: 300
  }
}));

import { AppScope, Role } from "@prisma/client";
import { OpsPasswordPolicyGuard } from "./ops-password-policy.guard";

describe("OpsPasswordPolicyGuard", () => {
  it("uses Redis cache after first DB read", async () => {
    const cache = new Map<string, string>();
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          status: "active",
          role: Role.owner,
          mustChangePassword: false
        })
      }
    };
    const redis = {
      client: {
        get: jest.fn(async (key: string) => cache.get(key) ?? null),
        set: jest.fn(async (key: string, value: string) => {
          cache.set(key, value);
          return "OK";
        }),
        del: jest.fn()
      }
    };

    const guard = new OpsPasswordPolicyGuard(prisma as never, redis as never);
    const request = {
      user: {
        sub: "user-1",
        role: Role.owner,
        app_scope: AppScope.ops
      }
    };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request
      })
    };

    await expect(guard.canActivate(context as never)).resolves.toBe(true);
    await expect(guard.canActivate(context as never)).resolves.toBe(true);

    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(redis.client.set).toHaveBeenCalledWith(
      "ops:policy:user-1",
      expect.any(String),
      "EX",
      300
    );
  });
});
