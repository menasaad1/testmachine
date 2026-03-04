import { CustomerLedgerType } from "@prisma/client";
import { CustomerService } from "@/modules/customer/customer.service";
import { getPrismaClient } from "./helpers/db";
import {
  seedActiveWheelConfig,
  seedCustomer
} from "./helpers/seed";

describe("customer wheel spin concurrency", () => {
  it("processes one spin row for same client_spin_id and returns consistent response", async () => {
    const prisma = getPrismaClient();
    await seedActiveWheelConfig(prisma, {
      version: 1,
      outcomes: [{ points: 25, weight: 100 }]
    });
    const customer = await seedCustomer(prisma, { plays: 1, points: 0 });

    const customerService = new CustomerService(
      prisma as never,
      { client: {} } as never,
      { generateShortWsToken: () => "noop" } as never
    );

    const clientSpinId = "spin-concurrency-001";
    const results = await Promise.allSettled(
      Array.from({ length: 10 }).map(() =>
        customerService.spinWheel(customer.id, {
          client_spin_id: clientSpinId
        })
      )
    );

    const successes = results.filter(
      (
        result
      ): result is PromiseFulfilledResult<
        Awaited<ReturnType<CustomerService["spinWheel"]>>
      > => result.status === "fulfilled"
    );

    expect(successes).toHaveLength(10);

    const first = JSON.stringify(successes[0].value);
    expect(successes.every((result) => JSON.stringify(result.value) === first)).toBe(true);

    const spinRows = await prisma.wheelSpin.findMany({
      where: {
        customerId: customer.id,
        clientSpinId
      }
    });
    expect(spinRows).toHaveLength(1);

    const wallet = await prisma.customerWallet.findUniqueOrThrow({
      where: { customerId: customer.id }
    });
    expect(wallet.playsBalance).toBe(0);

    const spinLedgerRows = await prisma.customerWalletLedger.count({
      where: {
        customerId: customer.id,
        txType: CustomerLedgerType.SPIN_REWARD
      }
    });
    expect(spinLedgerRows).toBe(1);
  });
});
