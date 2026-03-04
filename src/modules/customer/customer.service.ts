import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import {
  CustomerLedgerType,
  Prisma,
  RedeemTokenStatus,
  WrapperStatus
} from "@prisma/client";
import { AuthService } from "@/modules/auth/auth.service";
import { env } from "@/config/env";
import { PrismaService } from "@/infra/prisma/prisma.service";
import { RedisService } from "@/infra/redis/redis.service";
import { ERROR_CODES } from "@/shared/constants";
import { sha256 } from "@/shared/hash.util";
import {
  isUniqueConstraintErrorOn,
  withSerializableRetry
} from "@/shared/prisma-retry.util";
import { generateNumericCode } from "@/shared/random.util";
import { pickWheelOutcome } from "./wheel.util";

@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly authService: AuthService
  ) {}

  async getWallet(customerId: string): Promise<{
    points_balance: number;
    plays_balance: number;
    lifetime_points_earned: number;
  }> {
    this.assertCustomerAppEnabled();
    const wallet = await this.ensureWallet(customerId);
    return {
      points_balance: wallet.pointsBalance,
      plays_balance: wallet.playsBalance,
      lifetime_points_earned: wallet.lifetimePointsEarned
    };
  }

  async redeemWrapperCode(
    customerId: string,
    payload: { qr_code: string; fallback_code?: string }
  ): Promise<{
    plays_added: number;
    plays_balance: number;
    daily_redeemed_count: number;
    daily_limit: number;
  }> {
    this.assertCustomerAppEnabled();
    const qrHash = sha256(payload.qr_code.trim());
    const fallbackHash = payload.fallback_code ? sha256(payload.fallback_code.trim()) : null;
    const today = new Date();
    const dayStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

    const result = await withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const wrapper = await tx.wrapperCode.findFirst({
            where: {
              OR: [
                { codeHash: qrHash },
                ...(fallbackHash ? [{ fallbackCodeHash: fallbackHash }] : [])
              ]
            }
          });
          if (!wrapper) {
            throw new NotFoundException({
              code: ERROR_CODES.wrapperInvalid,
              message: "Wrapper code not found"
            });
          }
          if (wrapper.status !== WrapperStatus.UNUSED) {
            throw new BadRequestException({
              code: ERROR_CODES.wrapperAlreadyUsed,
              message: "Wrapper code already used"
            });
          }

          const daily = await tx.customerDailyStat.findUnique({
            where: {
              customerId_statDate: {
                customerId,
                statDate: dayStart
              }
            }
          });
          if ((daily?.wrappersRedeemedCount ?? 0) >= 20) {
            throw new HttpException(
              {
                code: ERROR_CODES.wrapperDailyLimitReached,
                message: "Daily wrapper limit reached"
              },
              HttpStatus.TOO_MANY_REQUESTS
            );
          }

          const wrapperUpdate = await tx.wrapperCode.updateMany({
            where: {
              id: wrapper.id,
              status: WrapperStatus.UNUSED
            },
            data: {
              status: WrapperStatus.USED,
              redeemedByCustomerId: customerId,
              redeemedAt: new Date()
            }
          });
          if (wrapperUpdate.count !== 1) {
            throw new BadRequestException({
              code: ERROR_CODES.wrapperAlreadyUsed,
              message: "Wrapper already consumed"
            });
          }

          const updatedDaily = await tx.customerDailyStat.upsert({
            where: {
              customerId_statDate: {
                customerId,
                statDate: dayStart
              }
            },
            create: {
              customerId,
              statDate: dayStart,
              wrappersRedeemedCount: 1
            },
            update: {
              wrappersRedeemedCount: {
                increment: 1
              }
            }
          });

          const wallet = await tx.customerWallet.upsert({
            where: { customerId },
            create: {
              customerId,
              playsBalance: 3
            },
            update: {
              playsBalance: {
                increment: 3
              }
            }
          });

          await tx.customerWalletLedger.create({
            data: {
              customerId,
              txType: CustomerLedgerType.WRAPPER_REDEEM,
              playsDelta: 3,
              pointsDelta: 0,
              refType: "wrapper_code",
              refId: wrapper.id,
              idempotencyKey: `wrapper:${wrapper.id}`
            }
          });

          return {
            plays_added: 3,
            plays_balance: wallet.playsBalance,
            daily_redeemed_count: updatedDaily.wrappersRedeemedCount,
            daily_limit: 20
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable
        }
      )
    );

    return result;
  }

  async spinWheel(
    customerId: string,
    payload: { client_spin_id: string }
  ): Promise<{
    awarded_points: number;
    plays_balance: number;
    points_balance: number;
    unlocked_minigame_key?: string;
  }> {
    this.assertCustomerAppEnabled();
    const wheelConfig = await this.getActiveWheelConfig();

    try {
      return await withSerializableRetry(() =>
        this.prisma.$transaction(
          async (tx) => {
            const existing = await tx.wheelSpin.findUnique({
              where: {
                customerId_clientSpinId: {
                  customerId,
                  clientSpinId: payload.client_spin_id
                }
              }
            });
            if (existing) {
              const wallet = await tx.customerWallet.upsert({
                where: { customerId },
                create: {
                  customerId,
                  pointsBalance: 0,
                  playsBalance: 0
                },
                update: {}
              });
              return {
                awarded_points: existing.awardedPoints,
                plays_balance: wallet.playsBalance,
                points_balance: wallet.pointsBalance,
                unlocked_minigame_key: existing.unlockedMinigameKey ?? undefined
              };
            }

            const outcome = pickWheelOutcome(
              wheelConfig.configJson as Record<string, unknown>
            );

            const wallet = await tx.customerWallet.upsert({
              where: { customerId },
              create: {
                customerId,
                pointsBalance: 0,
                playsBalance: 0
              },
              update: {}
            });
            if (wallet.playsBalance <= 0) {
              throw new BadRequestException({
                code: ERROR_CODES.playsInsufficient,
                message: "No plays available"
              });
            }

            const updatedWallet = await tx.customerWallet.update({
              where: { customerId },
              data: {
                playsBalance: { decrement: 1 },
                pointsBalance: { increment: outcome.points },
                lifetimePointsEarned: { increment: outcome.points }
              }
            });

            const spin = await tx.wheelSpin.create({
              data: {
                customerId,
                clientSpinId: payload.client_spin_id,
                wheelConfigVersion: wheelConfig.version,
                awardedPoints: outcome.points,
                playsBefore: wallet.playsBalance,
                playsAfter: updatedWallet.playsBalance,
                unlockedMinigameKey: outcome.minigameKey ?? null
              }
            });

            await tx.customerWalletLedger.create({
              data: {
                customerId,
                txType: CustomerLedgerType.SPIN_REWARD,
                playsDelta: -1,
                pointsDelta: outcome.points,
                refType: "wheel_spin",
                refId: spin.id,
                idempotencyKey: `spin:${payload.client_spin_id}`
              }
            });

            if (outcome.minigameKey) {
              await tx.minigameUnlock.upsert({
                where: {
                  customerId_minigameKey: {
                    customerId,
                    minigameKey: outcome.minigameKey
                  }
                },
                create: {
                  customerId,
                  minigameKey: outcome.minigameKey,
                  sourceSpinId: spin.id
                },
                update: {}
              });
            }

            return {
              awarded_points: outcome.points,
              plays_balance: updatedWallet.playsBalance,
              points_balance: updatedWallet.pointsBalance,
              unlocked_minigame_key: outcome.minigameKey
            };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable
          }
        )
      );
    } catch (error) {
      if (isUniqueConstraintErrorOn(error, ["customer_id", "client_spin_id"])) {
        return this.getExistingSpinResponse(customerId, payload.client_spin_id);
      }

      const existing = await this.tryGetExistingSpinResponse(
        customerId,
        payload.client_spin_id
      );
      if (existing) {
        return existing;
      }
      throw error;
    }
  }

  async listRewards(cursor?: string, limit = 20): Promise<{
    items: Array<{
      id: string;
      name: string;
      points_cost: number;
      active: boolean;
      image_url: string | null;
    }>;
    next_cursor: string | null;
  }> {
    this.assertCustomerAppEnabled();
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.reward.findMany({
      where: { active: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: safeLimit + 1,
      ...(cursor
        ? {
            cursor: { id: cursor },
            skip: 1
          }
        : {})
    });
    const hasMore = rows.length > safeLimit;
    const items = rows.slice(0, safeLimit).map((reward) => ({
      id: reward.id,
      name: reward.name,
      points_cost: reward.pointsCost,
      active: reward.active,
      image_url: reward.imageUrl ?? null
    }));
    return {
      items,
      next_cursor: hasMore ? rows[safeLimit].id : null
    };
  }

  async createRedeemToken(
    customerId: string,
    rewardId: string,
    idempotencyKey: string
  ): Promise<{
    token_id: string;
    redeem_token: string;
    expires_at: string;
    reward: { id: string; name: string; points_cost: number };
  }> {
    this.assertCustomerAppEnabled();
    await this.enforceRedeemTokenRateLimit(customerId);

    const reward = await this.prisma.reward.findUnique({
      where: { id: rewardId }
    });
    if (!reward || !reward.active) {
      throw new BadRequestException({
        code: ERROR_CODES.rewardInactive,
        message: "Reward not active"
      });
    }

    const wallet = await this.ensureWallet(customerId);
    if (wallet.pointsBalance < reward.pointsCost) {
      throw new ForbiddenException({
        code: ERROR_CODES.customerPointsInsufficient,
        message: "Insufficient points"
      });
    }

    const tokenPlain = generateNumericCode(12);
    const tokenHash = sha256(tokenPlain);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    const token = await this.prisma.customerRedeemToken.create({
      data: {
        tokenHash,
        customerId,
        rewardId: reward.id,
        pointsCostSnapshot: reward.pointsCost,
        merchantCostSnapshotMinor: reward.merchantCostMinor,
        status: RedeemTokenStatus.ACTIVE,
        expiresAt,
        idempotencyKey
      }
    });

    return {
      token_id: token.id,
      redeem_token: tokenPlain,
      expires_at: token.expiresAt.toISOString(),
      reward: {
        id: reward.id,
        name: reward.name,
        points_cost: reward.pointsCost
      }
    };
  }

  async getRedeemToken(
    customerId: string,
    tokenId: string
  ): Promise<{
    token_id: string;
    status: RedeemTokenStatus;
    expires_at: string;
    reward: { id: string; name: string; points_cost: number };
  }> {
    this.assertCustomerAppEnabled();
    const token = await this.prisma.customerRedeemToken.findUnique({
      where: { id: tokenId },
      include: {
        reward: true
      }
    });
    if (!token || token.customerId !== customerId) {
      throw new NotFoundException({
        code: ERROR_CODES.tokenInvalid,
        message: "Token not found"
      });
    }

    let status = token.status;
    if (status === RedeemTokenStatus.ACTIVE && token.expiresAt.getTime() <= Date.now()) {
      const updated = await this.prisma.customerRedeemToken.update({
        where: { id: token.id },
        data: {
          status: RedeemTokenStatus.EXPIRED
        }
      });
      status = updated.status;
    }

    return {
      token_id: token.id,
      status,
      expires_at: token.expiresAt.toISOString(),
      reward: {
        id: token.reward.id,
        name: token.reward.name,
        points_cost: token.reward.pointsCost
      }
    };
  }

  async listUnlockedMinigames(
    customerId: string
  ): Promise<{ items: Array<{ minigame_key: string; unlocked_at: string }> }> {
    this.assertCustomerAppEnabled();
    const items = await this.prisma.minigameUnlock.findMany({
      where: { customerId },
      orderBy: { unlockedAt: "desc" },
      select: {
        minigameKey: true,
        unlockedAt: true
      }
    });
    return {
      items: items.map((item) => ({
        minigame_key: item.minigameKey,
        unlocked_at: item.unlockedAt.toISOString()
      }))
    };
  }

  issueWsToken(customerId: string): { ws_token: string; expires_in_sec: number } {
    this.assertCustomerAppEnabled();
    return {
      ws_token: this.authService.generateShortWsToken(customerId, "customer"),
      expires_in_sec: 120
    };
  }

  private assertCustomerAppEnabled(): void {
    if (!env.TRIAL_DISABLE_CUSTOMER_APP) {
      return;
    }
    throw new ForbiddenException({
      code: ERROR_CODES.authForbiddenRole,
      message: "Customer app is disabled for trial rollout"
    });
  }

  private async enforceRedeemTokenRateLimit(customerId: string): Promise<void> {
    const key = `redeem-token:create:${customerId}`;
    const count = await this.redis.client.incr(key);
    if (count === 1) {
      await this.redis.client.expire(key, 60 * 60);
    }
    if (count > 20) {
      throw new HttpException(
        {
          code: ERROR_CODES.tokenCreateRateLimit,
          message: "Redeem token creation rate exceeded"
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  private async ensureWallet(customerId: string) {
    return this.prisma.customerWallet.upsert({
      where: { customerId },
      create: {
        customerId,
        pointsBalance: 0,
        playsBalance: 0,
        lifetimePointsEarned: 0
      },
      update: {}
    });
  }

  private async getActiveWheelConfig() {
    const active = await this.prisma.wheelConfig.findFirst({
      where: { isActive: true },
      orderBy: { version: "desc" }
    });
    if (active) {
      return active;
    }
    return this.prisma.wheelConfig.create({
      data: {
        version: 1,
        isActive: true,
        configJson: {
          outcomes: [
            { points: 5, weight: 40 },
            { points: 10, weight: 30 },
            { points: 20, weight: 20 },
            { points: 50, weight: 8 },
            { points: 100, weight: 2, minigameKey: "tap_rush" }
          ]
        }
      }
    });
  }

  private async getExistingSpinResponse(customerId: string, clientSpinId: string) {
    const existing = await this.tryGetExistingSpinResponse(customerId, clientSpinId, 200);
    if (existing) {
      return existing;
    }

    throw new BadRequestException({
      code: ERROR_CODES.validation,
      message: "Unable to resolve spin idempotency result"
    });
  }

  private async tryGetExistingSpinResponse(
    customerId: string,
    clientSpinId: string,
    maxAttempts = 100
  ): Promise<{
    awarded_points: number;
    plays_balance: number;
    points_balance: number;
    unlocked_minigame_key?: string;
  } | null> {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const existing = await this.prisma.wheelSpin.findUnique({
        where: {
          customerId_clientSpinId: {
            customerId,
            clientSpinId
          }
        }
      });
      if (existing) {
        const wallet = await this.ensureWallet(customerId);
        return {
          awarded_points: existing.awardedPoints,
          plays_balance: wallet.playsBalance,
          points_balance: wallet.pointsBalance,
          unlocked_minigame_key: existing.unlockedMinigameKey ?? undefined
        };
      }

      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
    }
    return null;
  }
}
