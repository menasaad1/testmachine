import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { env } from "@/config/env";
import { PrismaService } from "@/infra/prisma/prisma.service";

@Injectable()
export class TokenCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TokenCleanupService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    if (env.APP_ROLE !== "worker") {
      return;
    }
    const intervalMs = Math.max(300, env.TOKEN_CLEANUP_INTERVAL_SEC) * 1000;
    this.timer = setInterval(() => void this.runCleanup(), intervalMs);
    void this.runCleanup();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runCleanup(now = new Date()): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      const otpCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const refreshCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const resetCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

      const [otpResult, refreshResult, resetResult] = await this.prisma.$transaction([
        this.prisma.otpChallenge.deleteMany({
          where: {
            expiresAt: {
              lt: otpCutoff
            }
          }
        }),
        this.prisma.refreshToken.deleteMany({
          where: {
            OR: [
              {
                revokedAt: {
                  not: null,
                  lt: refreshCutoff
                }
              },
              {
                expiresAt: {
                  lt: refreshCutoff
                }
              }
            ]
          }
        }),
        this.prisma.passwordResetToken.deleteMany({
          where: {
            OR: [
              {
                usedAt: {
                  not: null,
                  lt: resetCutoff
                }
              },
              {
                expiresAt: {
                  lt: resetCutoff
                }
              }
            ]
          }
        })
      ]);

      this.logger.log(
        `Token cleanup done otp=${otpResult.count} refresh=${refreshResult.count} password_reset=${resetResult.count}`
      );
    } catch (error) {
      this.logger.error(`Token cleanup failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
