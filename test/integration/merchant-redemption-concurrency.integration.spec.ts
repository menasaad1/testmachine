import { HttpException } from "@nestjs/common";
import {
  CustomerLedgerType,
  MerchantTxType,
  Role,
  RedeemTokenStatus,
  UserStatus
} from "@prisma/client";

jest.mock("@/infra/mqtt/mqtt.service", () => ({
  MqttService: class MqttServiceMock {}
}));
jest.mock("@/modules/auth/auth.service", () => ({
  AuthService: class AuthServiceMock {}
}));

import { OperationsService } from "@/modules/operations/operations.service";
import { ERROR_CODES } from "@/shared/constants";
import { getPrismaClient } from "./helpers/db";
import {
  seedCustomer,
  seedMerchant,
  seedOwner,
  seedRedeemToken,
  seedReward
} from "./helpers/seed";

function extractErrorCode(error: unknown): string {
  if (error instanceof HttpException) {
    const payload = error.getResponse();
    if (typeof payload === "object" && payload !== null && "code" in payload) {
      return String((payload as Record<string, unknown>).code);
    }
  }
  return "UNKNOWN";
}

describe("merchant confirm redemption concurrency", () => {
  it("rejects redemption when merchant is disabled", async () => {
    const prisma = getPrismaClient();
    const { user: merchantUser, merchant } = await seedMerchant(prisma, 200);
    await prisma.merchant.update({
      where: { id: merchant.id },
      data: { status: UserStatus.disabled }
    });

    const operationsService = new OperationsService(
      prisma as never,
      { publishCommand: async () => undefined } as never,
      { generateShortWsToken: () => "noop" } as never,
      { client: { del: async () => 0 } } as never
    );

    let rejectedCode = "UNKNOWN";
    try {
      await operationsService.confirmMerchantRedemption(
        {
          sub: merchantUser.id,
          role: Role.merchant
        },
        {
          redeem_token: "ANY-TOKEN",
          idempotency_key: "disabled-merchant-check"
        }
      );
    } catch (error) {
      rejectedCode = extractErrorCode(error);
    }

    expect(rejectedCode).toBe(ERROR_CODES.forbidden);
  });

  it("allows one confirm and returns TOKEN_ALREADY_USED for concurrent replay", async () => {
    const prisma = getPrismaClient();
    const owner = await seedOwner(prisma);
    const customer = await seedCustomer(prisma, { points: 100, plays: 0 });
    const { user: merchantUser, merchant } = await seedMerchant(prisma, 500);
    const reward = await seedReward(prisma, owner.id, {
      pointsCost: 40,
      merchantCostMinor: 120,
      active: true
    });

    const rawToken = "merchant-race-token-001";
    const redeemToken = await seedRedeemToken(prisma, {
      customerId: customer.id,
      rewardId: reward.id,
      rawToken,
      pointsCostSnapshot: 40,
      merchantCostSnapshotMinor: 120
    });

    const operationsService = new OperationsService(
      prisma as never,
      { publishCommand: async () => undefined } as never,
      { generateShortWsToken: () => "noop" } as never,
      { client: { del: async () => 0 } } as never
    );

    const merchantAuth = {
      sub: merchantUser.id,
      role: Role.merchant
    };

    const [first, second] = await Promise.allSettled([
      operationsService.confirmMerchantRedemption(merchantAuth, {
        redeem_token: rawToken,
        idempotency_key: "confirm-race-1"
      }),
      operationsService.confirmMerchantRedemption(merchantAuth, {
        redeem_token: rawToken,
        idempotency_key: "confirm-race-2"
      })
    ]);

    const settled = [first, second];
    const successes = settled.filter(
      (
        result
      ): result is PromiseFulfilledResult<
        Awaited<ReturnType<OperationsService["confirmMerchantRedemption"]>>
      > => result.status === "fulfilled"
    );
    const failures = settled.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected"
    );

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(extractErrorCode(failures[0].reason)).toBe(ERROR_CODES.tokenAlreadyUsed);

    const redemptionCount = await prisma.redemption.count({
      where: {
        redeemTokenId: redeemToken.id
      }
    });
    expect(redemptionCount).toBe(1);

    const tokenAfter = await prisma.customerRedeemToken.findUniqueOrThrow({
      where: { id: redeemToken.id }
    });
    expect(tokenAfter.status).toBe(RedeemTokenStatus.USED);
    expect(tokenAfter.usedAt).not.toBeNull();

    const customerWallet = await prisma.customerWallet.findUniqueOrThrow({
      where: { customerId: customer.id }
    });
    expect(customerWallet.pointsBalance).toBe(60);

    const merchantAfter = await prisma.merchant.findUniqueOrThrow({
      where: { id: merchant.id }
    });
    expect(merchantAfter.balanceMinor).toBe(380);

    const customerDebits = await prisma.customerWalletLedger.count({
      where: {
        customerId: customer.id,
        txType: CustomerLedgerType.REDEEM_DEBIT,
        refId: redeemToken.id
      }
    });
    expect(customerDebits).toBe(1);

    const merchantDebits = await prisma.merchantBalanceLedger.count({
      where: {
        merchantId: merchant.id,
        txType: MerchantTxType.REDEMPTION_DEBIT,
        refId: redeemToken.id
      }
    });
    expect(merchantDebits).toBe(1);
  });
});
