import {
  Prisma,
  PrismaClient,
  Role,
  RedeemTokenStatus,
  UserStatus,
  WrapperStatus
} from "@prisma/client";
import { sha256 } from "@/shared/hash.util";

let sequence = 0;

function nextPhone(prefix: string): string {
  sequence += 1;
  return `+1555${prefix}${sequence.toString().padStart(6, "0")}`;
}

export async function seedOwner(prisma: PrismaClient) {
  return prisma.user.create({
    data: {
      phoneE164: nextPhone("10"),
      role: Role.owner,
      status: UserStatus.active,
      displayName: "Owner Test"
    }
  });
}

export async function seedCustomer(
  prisma: PrismaClient,
  options?: { points?: number; plays?: number }
) {
  const user = await prisma.user.create({
    data: {
      phoneE164: nextPhone("20"),
      role: Role.customer,
      status: UserStatus.active,
      displayName: "Customer Test"
    }
  });

  await prisma.customerWallet.upsert({
    where: { customerId: user.id },
    create: {
      customerId: user.id,
      pointsBalance: options?.points ?? 0,
      playsBalance: options?.plays ?? 0,
      lifetimePointsEarned: options?.points ?? 0
    },
    update: {
      pointsBalance: options?.points ?? 0,
      playsBalance: options?.plays ?? 0,
      lifetimePointsEarned: options?.points ?? 0
    }
  });

  return user;
}

export async function seedMerchant(prisma: PrismaClient, balanceMinor = 0) {
  const user = await prisma.user.create({
    data: {
      phoneE164: nextPhone("30"),
      role: Role.merchant,
      status: UserStatus.active,
      displayName: "Merchant Test"
    }
  });

  const merchant = await prisma.merchant.create({
    data: {
      userId: user.id,
      branchName: `Branch ${sequence}`,
      branchCode: `BR-${sequence.toString().padStart(4, "0")}`,
      balanceMinor
    }
  });

  return { user, merchant };
}

export async function seedReward(
  prisma: PrismaClient,
  ownerUserId: string,
  options?: { pointsCost?: number; merchantCostMinor?: number; active?: boolean }
) {
  return prisma.reward.create({
    data: {
      name: `Reward ${sequence + 1}`,
      description: "Integration reward",
      pointsCost: options?.pointsCost ?? 10,
      merchantCostMinor: options?.merchantCostMinor ?? 100,
      active: options?.active ?? true,
      createdByUserId: ownerUserId,
      updatedByUserId: ownerUserId
    }
  });
}

export async function seedActiveWheelConfig(
  prisma: PrismaClient,
  options?: {
    version?: number;
    outcomes?: Array<{ points: number; weight: number; minigameKey?: string }>;
  }
) {
  const version = options?.version ?? 1;
  const outcomes =
    options?.outcomes ??
    [
      { points: 5, weight: 50 },
      { points: 10, weight: 30 },
      { points: 20, weight: 15 },
      { points: 50, weight: 5 }
    ];

  await prisma.wheelConfig.updateMany({
    where: { isActive: true },
    data: { isActive: false }
  });

  return prisma.wheelConfig.upsert({
    where: { version },
    create: {
      version,
      isActive: true,
      configJson: {
        outcomes
      } satisfies Prisma.InputJsonValue
    },
    update: {
      isActive: true,
      configJson: {
        outcomes
      } satisfies Prisma.InputJsonValue
    }
  });
}

export async function seedRedeemToken(
  prisma: PrismaClient,
  options: {
    customerId: string;
    rewardId: string;
    rawToken: string;
    pointsCostSnapshot: number;
    merchantCostSnapshotMinor: number;
    status?: RedeemTokenStatus;
    expiresInMinutes?: number;
    idempotencyKey?: string;
  }
) {
  const now = Date.now();
  return prisma.customerRedeemToken.create({
    data: {
      tokenHash: sha256(options.rawToken),
      customerId: options.customerId,
      rewardId: options.rewardId,
      pointsCostSnapshot: options.pointsCostSnapshot,
      merchantCostSnapshotMinor: options.merchantCostSnapshotMinor,
      status: options.status ?? RedeemTokenStatus.ACTIVE,
      expiresAt: new Date(now + (options.expiresInMinutes ?? 15) * 60 * 1000),
      idempotencyKey: options.idempotencyKey ?? null
    }
  });
}

export async function seedWrapperCodes(
  prisma: PrismaClient,
  ownerUserId: string,
  count: number
): Promise<Array<{ id: string; rawCode: string }>> {
  const batch = await prisma.wrapperCodeBatch.create({
    data: {
      batchName: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdByUserId: ownerUserId
    }
  });

  const rows: Array<{ id: string; rawCode: string }> = [];
  for (let index = 0; index < count; index += 1) {
    const rawCode = `WRAP-${Date.now()}-${sequence}-${index}-${Math.random().toString(36).slice(2, 8)}`;
    const created = await prisma.wrapperCode.create({
      data: {
        batchId: batch.id,
        codeHash: sha256(rawCode),
        status: WrapperStatus.UNUSED
      }
    });
    rows.push({ id: created.id, rawCode });
  }

  return rows;
}
