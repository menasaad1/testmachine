import { createHash } from "node:crypto";
import { Algorithm, hash } from "@node-rs/argon2";
import {
  PrismaClient,
  RedeemTokenStatus,
  Role,
  UserStatus
} from "@prisma/client";

const prisma = new PrismaClient();

function env(name, fallback = "") {
  const value = process.env[name];
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return fallback;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

const ARGON_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32
};

const config = {
  machineUuid: env("LOCAL_MACHINE_UUID", "00000000-0000-0000-0000-000000000001"),
  machineCode: env("LOCAL_MACHINE_CODE", "DEV-MACHINE-001"),
  ownerEmail: env("LOCAL_OWNER_EMAIL", "owner@local.test"),
  salesEmail: env("LOCAL_SALES_EMAIL", "sales@local.test"),
  merchantEmail: env("LOCAL_MERCHANT_EMAIL", "merchant@local.test"),
  ownerPhone: env("LOCAL_OWNER_PHONE", "+201011111111"),
  salesPhone: env("LOCAL_SALES_PHONE", "+201012222222"),
  merchantPhone: env("LOCAL_MERCHANT_PHONE", "+201113333333"),
  customerPhone: env("LOCAL_CUSTOMER_PHONE", "+201514444444"),
  ownerPassword: env("LOCAL_OWNER_PASSWORD", "Owner#12345"),
  salesTempPassword: env("LOCAL_SALES_TEMP_PASSWORD", "Sales#12345"),
  merchantTempPassword: env("LOCAL_MERCHANT_TEMP_PASSWORD", "Merchant#12345"),
  redeemToken: env("LOCAL_REDEEM_TOKEN", "LOCAL-REDEEM-0001"),
  branchCode: env("LOCAL_MERCHANT_BRANCH_CODE", "LOCAL-BRANCH-001"),
  branchName: env("LOCAL_MERCHANT_BRANCH_NAME", "Local Demo Branch"),
  merchantAddressText: env("LOCAL_MERCHANT_ADDRESS_TEXT", "القاهرة - مدينة نصر"),
  rewardName: env("LOCAL_REWARD_NAME", "Local Demo Reward"),
  rewardDescription: env("LOCAL_REWARD_DESCRIPTION", "Seeded reward for local end-to-end flow"),
  rewardPointsCost: Number(env("LOCAL_REWARD_POINTS_COST", "25")),
  rewardMerchantCostMinor: Number(env("LOCAL_REWARD_MERCHANT_COST_MINOR", "500")),
  machineCapacity: Number(env("LOCAL_MACHINE_CAPACITY", "200")),
  machineStock: Number(env("LOCAL_MACHINE_STOCK_CURRENT", "150")),
  heartbeatIntervalSec: Number(env("LOCAL_MACHINE_HEARTBEAT_INTERVAL_SEC", "120")),
  merchantMinBalanceMinor: Number(env("LOCAL_MERCHANT_MIN_BALANCE_MINOR", "50000"))
};

async function ensureUser({
  email,
  phone,
  role,
  displayName,
  password,
  mustChangePassword
}) {
  const passwordHash = await hash(password, ARGON_OPTIONS);
  const [existingByPhone, existingByEmail] = await Promise.all([
    prisma.user.findUnique({
      where: { phoneE164: phone }
    }),
    email
      ? prisma.user.findUnique({
          where: { email }
        })
      : Promise.resolve(null)
  ]);

  if (
    existingByPhone &&
    existingByEmail &&
    existingByPhone.id !== existingByEmail.id
  ) {
    throw new Error(
      `Identity conflict for role ${role}: phone ${phone} and email ${email} belong to different users`
    );
  }

  const existing = existingByPhone ?? existingByEmail;

  if (!existing) {
    return prisma.user.create({
      data: {
        email,
        phoneE164: phone,
        passwordHash,
        mustChangePassword,
        role,
        status: UserStatus.active,
        displayName
      }
    });
  }

  if (existing.role !== role) {
    throw new Error(`Phone ${phone} already belongs to role ${existing.role}, expected ${role}`);
  }

  const shouldUpdate =
    existing.displayName !== displayName ||
    existing.status !== UserStatus.active ||
    existing.email !== email ||
    existing.phoneE164 !== phone ||
    existing.mustChangePassword !== mustChangePassword;
  if (!shouldUpdate) {
    return existing;
  }

  return prisma.user.update({
    where: { id: existing.id },
    data: {
      email,
      phoneE164: phone,
      passwordHash,
      mustChangePassword,
      displayName,
      status: UserStatus.active
    }
  });
}

async function ensureMerchantProfile(merchantUserId) {
  const existingByUser = await prisma.merchant.findUnique({
    where: { userId: merchantUserId }
  });

  if (existingByUser) {
    const patch = {
      branchName: config.branchName,
      addressText: config.merchantAddressText,
      status: UserStatus.active
    };

    const next = await prisma.merchant.update({
      where: { id: existingByUser.id },
      data: patch
    });

    if (next.balanceMinor < config.merchantMinBalanceMinor) {
      const diff = config.merchantMinBalanceMinor - next.balanceMinor;
      return prisma.merchant.update({
        where: { id: existingByUser.id },
        data: {
          balanceMinor: {
            increment: diff
          }
        }
      });
    }
    return next;
  }

  const branchCodeOwner = await prisma.merchant.findUnique({
    where: { branchCode: config.branchCode }
  });

  const branchCode =
    branchCodeOwner && branchCodeOwner.userId !== merchantUserId
      ? `LOCAL-${merchantUserId.slice(0, 8).toUpperCase()}`
      : config.branchCode;

  return prisma.merchant.create({
    data: {
      userId: merchantUserId,
      branchName: config.branchName,
      branchCode,
      addressText: config.merchantAddressText,
      balanceMinor: config.merchantMinBalanceMinor,
      status: UserStatus.active
    }
  });
}

async function ensureCustomerWallet(customerId) {
  return prisma.customerWallet.upsert({
    where: { customerId },
    create: {
      customerId,
      pointsBalance: 300,
      playsBalance: 3,
      lifetimePointsEarned: 300
    },
    update: {
      pointsBalance: {
        set: 300
      },
      playsBalance: {
        set: 3
      },
      lifetimePointsEarned: {
        set: 300
      }
    }
  });
}

async function ensureReward(ownerUserId) {
  const existing = await prisma.reward.findFirst({
    where: {
      name: config.rewardName
    },
    orderBy: {
      createdAt: "asc"
    }
  });

  if (!existing) {
    return prisma.reward.create({
      data: {
        name: config.rewardName,
        description: config.rewardDescription,
        pointsCost: config.rewardPointsCost,
        merchantCostMinor: config.rewardMerchantCostMinor,
        active: true,
        createdByUserId: ownerUserId,
        updatedByUserId: ownerUserId
      }
    });
  }

  return prisma.reward.update({
    where: { id: existing.id },
    data: {
      description: config.rewardDescription,
      pointsCost: config.rewardPointsCost,
      merchantCostMinor: config.rewardMerchantCostMinor,
      active: true,
      updatedByUserId: ownerUserId
    }
  });
}

async function ensureMachine() {
  return prisma.machine.upsert({
    where: { id: config.machineUuid },
    create: {
      id: config.machineUuid,
      machineCode: config.machineCode,
      mqttClientId: config.machineUuid,
      status: "offline",
      connectionState: "unknown",
      capacity: config.machineCapacity,
      stockCurrent: config.machineStock,
      firmwareVersion: "local-sim",
      hardwareModel: "SIMULATOR",
      boardVariant: "LOCAL",
      heartbeatIntervalSec: config.heartbeatIntervalSec
    },
    update: {
      machineCode: config.machineCode,
      mqttClientId: config.machineUuid,
      capacity: config.machineCapacity,
      stockCurrent: config.machineStock,
      heartbeatIntervalSec: config.heartbeatIntervalSec
    }
  });
}

async function ensureSalesAssignment(machineId, salesUserId, actorUserId) {
  const activeAssignment = await prisma.machineSalesAssignment.findFirst({
    where: {
      machineId,
      salesUserId,
      unassignedAt: null
    }
  });

  if (activeAssignment) {
    return activeAssignment;
  }

  await prisma.machineSalesAssignment.updateMany({
    where: {
      machineId,
      unassignedAt: null
    },
    data: {
      unassignedAt: new Date()
    }
  });

  return prisma.machineSalesAssignment.create({
    data: {
      machineId,
      salesUserId,
      assignedByUserId: actorUserId
    }
  });
}

async function ensureMerchantAssignment(machineId, merchantId, actorUserId) {
  const activeAssignment = await prisma.machineMerchantAssignment.findFirst({
    where: {
      machineId,
      merchantId,
      unassignedAt: null
    }
  });
  if (activeAssignment) {
    return activeAssignment;
  }

  await prisma.machineMerchantAssignment.updateMany({
    where: {
      machineId,
      unassignedAt: null
    },
    data: {
      unassignedAt: new Date()
    }
  });

  return prisma.machineMerchantAssignment.create({
    data: {
      machineId,
      merchantId,
      assignedByUserId: actorUserId
    }
  });
}

async function ensureRedeemToken(customerId, rewardId) {
  const tokenHash = sha256(config.redeemToken);
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24);

  const existing = await prisma.customerRedeemToken.findUnique({
    where: { tokenHash }
  });

  if (existing) {
    return prisma.customerRedeemToken.update({
      where: { id: existing.id },
      data: {
        customerId,
        rewardId,
        pointsCostSnapshot: config.rewardPointsCost,
        merchantCostSnapshotMinor: config.rewardMerchantCostMinor,
        status: RedeemTokenStatus.ACTIVE,
        expiresAt,
        usedAt: null,
        usedByMerchantId: null,
        idempotencyKey: null
      }
    });
  }

  return prisma.customerRedeemToken.create({
    data: {
      tokenHash,
      customerId,
      rewardId,
      pointsCostSnapshot: config.rewardPointsCost,
      merchantCostSnapshotMinor: config.rewardMerchantCostMinor,
      status: RedeemTokenStatus.ACTIVE,
      expiresAt
    }
  });
}

async function main() {
  const owner = await ensureUser({
    email: config.ownerEmail,
    phone: config.ownerPhone,
    role: Role.owner,
    displayName: "Local Owner",
    password: config.ownerPassword,
    mustChangePassword: false
  });

  const sales = await ensureUser({
    email: config.salesEmail,
    phone: config.salesPhone,
    role: Role.sales,
    displayName: "Local Sales",
    password: config.salesTempPassword,
    mustChangePassword: true
  });

  const merchantUser = await ensureUser({
    email: config.merchantEmail,
    phone: config.merchantPhone,
    role: Role.merchant,
    displayName: "Local Merchant",
    password: config.merchantTempPassword,
    mustChangePassword: true
  });

  const customer = await ensureUser({
    email: "customer@local.test",
    phone: config.customerPhone,
    role: Role.customer,
    displayName: "Local Customer",
    password: "Customer#12345",
    mustChangePassword: false
  });

  const merchant = await ensureMerchantProfile(merchantUser.id);
  await ensureCustomerWallet(customer.id);
  const reward = await ensureReward(owner.id);
  const machine = await ensureMachine();
  const assignment = await ensureSalesAssignment(machine.id, sales.id, owner.id);
  const merchantAssignment = await ensureMerchantAssignment(machine.id, merchant.id, owner.id);
  const redeemToken = await ensureRedeemToken(customer.id, reward.id);

  console.log(
    JSON.stringify(
      {
        ok: true,
        machine_uuid: machine.id,
        machine_code: machine.machineCode,
        owner_email: owner.email,
        owner_password: config.ownerPassword,
        sales_email: sales.email,
        sales_temp_password: config.salesTempPassword,
        merchant_email: merchantUser.email,
        merchant_temp_password: config.merchantTempPassword,
        owner_user_id: owner.id,
        sales_user_id: sales.id,
        merchant_user_id: merchantUser.id,
        merchant_id: merchant.id,
        customer_user_id: customer.id,
        reward_id: reward.id,
        assignment_id: assignment.id,
        merchant_assignment_id: merchantAssignment.id,
        redeem_token: config.redeemToken,
        redeem_token_id: redeemToken.id
      },
      null,
      2
    )
  );
}

main()
  .catch((error) => {
    console.error("local-seed failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
