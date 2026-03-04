import { HttpException } from "@nestjs/common";
import { CustomerService } from "@/modules/customer/customer.service";
import { ERROR_CODES } from "@/shared/constants";
import { getPrismaClient } from "./helpers/db";
import {
  seedCustomer,
  seedOwner,
  seedWrapperCodes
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

describe("customer wrapper redeem daily cap concurrency", () => {
  it("allows exactly 20 of 25 concurrent redeems and enforces daily cap", async () => {
    const prisma = getPrismaClient();
    const owner = await seedOwner(prisma);
    const customer = await seedCustomer(prisma, { plays: 0, points: 0 });
    const wrappers = await seedWrapperCodes(prisma, owner.id, 25);

    const customerService = new CustomerService(
      prisma as never,
      { client: {} } as never,
      { generateShortWsToken: () => "noop" } as never
    );

    const results = await Promise.allSettled(
      wrappers.map((wrapper) =>
        customerService.redeemWrapperCode(customer.id, {
          qr_code: wrapper.rawCode
        })
      )
    );

    const successes = results.filter(
      (result): result is PromiseFulfilledResult<Awaited<ReturnType<CustomerService["redeemWrapperCode"]>>> =>
        result.status === "fulfilled"
    );
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected"
    );

    expect(successes).toHaveLength(20);
    expect(failures).toHaveLength(5);

    const failureCodes = failures.map((failure) => extractErrorCode(failure.reason));
    expect(failureCodes.every((code) => code === ERROR_CODES.wrapperDailyLimitReached)).toBe(true);

    const wallet = await prisma.customerWallet.findUniqueOrThrow({
      where: { customerId: customer.id }
    });
    expect(wallet.playsBalance).toBe(60);

    const today = new Date();
    const dayStart = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
    );
    const dailyStat = await prisma.customerDailyStat.findUniqueOrThrow({
      where: {
        customerId_statDate: {
          customerId: customer.id,
          statDate: dayStart
        }
      }
    });
    expect(dailyStat.wrappersRedeemedCount).toBe(20);

    const usedWrapperCount = await prisma.wrapperCode.count({
      where: {
        redeemedByCustomerId: customer.id
      }
    });
    expect(usedWrapperCount).toBe(20);
  });
});
