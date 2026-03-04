import { getPrismaClient } from "./helpers/db";
import { seedCustomer } from "./helpers/seed";

describe("integration smoke", () => {
  it("connects to PostgreSQL and reads seeded wallet", async () => {
    const prisma = getPrismaClient();
    const customer = await seedCustomer(prisma, { points: 12, plays: 3 });

    const wallet = await prisma.customerWallet.findUnique({
      where: { customerId: customer.id }
    });

    expect(wallet).not.toBeNull();
    expect(wallet?.pointsBalance).toBe(12);
    expect(wallet?.playsBalance).toBe(3);
  });
});
