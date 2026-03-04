jest.mock("@/config/env", () => ({
  env: {
    APP_ROLE: "worker",
    TOKEN_CLEANUP_INTERVAL_SEC: 3600
  }
}));

import { TokenCleanupService } from "./token-cleanup.service";

describe("TokenCleanupService", () => {
  it("deletes expired and revoked token records with expected filters", async () => {
    const otpDeleteMany = jest.fn().mockResolvedValue({ count: 2 });
    const refreshDeleteMany = jest.fn().mockResolvedValue({ count: 3 });
    const resetDeleteMany = jest.fn().mockResolvedValue({ count: 4 });
    const transaction = jest.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops));

    const service = new TokenCleanupService({
      otpChallenge: { deleteMany: otpDeleteMany },
      refreshToken: { deleteMany: refreshDeleteMany },
      passwordResetToken: { deleteMany: resetDeleteMany },
      $transaction: transaction
    } as never);

    const now = new Date("2026-02-28T12:00:00.000Z");
    await service.runCleanup(now);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(otpDeleteMany).toHaveBeenCalledWith({
      where: {
        expiresAt: {
          lt: new Date("2026-02-27T12:00:00.000Z")
        }
      }
    });
    expect(refreshDeleteMany).toHaveBeenCalledWith({
      where: {
        OR: [
          {
            revokedAt: {
              not: null,
              lt: new Date("2026-02-21T12:00:00.000Z")
            }
          },
          {
            expiresAt: {
              lt: new Date("2026-02-21T12:00:00.000Z")
            }
          }
        ]
      }
    });
    expect(resetDeleteMany).toHaveBeenCalledWith({
      where: {
        OR: [
          {
            usedAt: {
              not: null,
              lt: new Date("2026-02-27T12:00:00.000Z")
            }
          },
          {
            expiresAt: {
              lt: new Date("2026-02-27T12:00:00.000Z")
            }
          }
        ]
      }
    });
  });
});
