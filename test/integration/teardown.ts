import { getPrismaClient, resetDatabase } from "./helpers/db";

export async function runIntegrationTeardown(): Promise<void> {
  const prisma = getPrismaClient();
  try {
    await resetDatabase(prisma);
  } catch {
    // Ignore teardown failures when DB is already unavailable.
  }
}
