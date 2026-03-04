import { execSync } from "node:child_process";
import * as path from "node:path";
import { Client } from "pg";
import { disconnectPrisma, getIntegrationDatabaseUrl, getPrismaClient, resetDatabase } from "./helpers/db";
import { runIntegrationTeardown } from "./teardown";

declare global {
  // eslint-disable-next-line no-var
  var __SB_INTEGRATION_DB_PREPARED__: boolean | undefined;
  // eslint-disable-next-line no-var
  var __SB_INTEGRATION_DB_CONNECTED__: boolean | undefined;
}

const backendRoot = path.resolve(__dirname, "../..");
jest.setTimeout(240_000);

async function waitForDatabaseReady(): Promise<void> {
  const testUrl = new URL(getIntegrationDatabaseUrl());
  const maxAttempts = 60;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const client = new Client({
      connectionString: testUrl.toString(),
      connectionTimeoutMillis: 2_000
    });

    try {
      await client.connect();
      await client.end();
      return;
    } catch {
      try {
        await client.end();
      } catch {
        // ignore close failures during retries
      }

      if (attempt === maxAttempts) {
        throw new Error("PostgreSQL is not reachable for integration tests.");
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
}

async function ensureTestDatabaseExists(): Promise<void> {
  const targetUrl = new URL(getIntegrationDatabaseUrl());
  const databaseName = targetUrl.pathname.replace(/^\//, "");

  const adminUrl = new URL(targetUrl.toString());
  adminUrl.pathname = "/postgres";

  const client = new Client({
    connectionString: adminUrl.toString()
  });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [databaseName]);
    if (exists.rowCount === 0) {
      const safeDbName = databaseName.replaceAll("\"", "\"\"");
      await client.query(`CREATE DATABASE "${safeDbName}"`);
    }
  } finally {
    await client.end();
  }
}

async function prepareDatabase(): Promise<void> {
  if (globalThis.__SB_INTEGRATION_DB_PREPARED__) {
    return;
  }

  await ensureTestDatabaseExists();

  execSync("npx prisma migrate deploy --schema prisma/schema.prisma", {
    cwd: backendRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: getIntegrationDatabaseUrl()
    }
  });

  globalThis.__SB_INTEGRATION_DB_PREPARED__ = true;
}

beforeAll(async () => {
  try {
    await waitForDatabaseReady();
    await prepareDatabase();
    const prisma = getPrismaClient();
    await prisma.$connect();
    globalThis.__SB_INTEGRATION_DB_CONNECTED__ = true;
    await resetDatabase(prisma);
  } catch (error) {
    globalThis.__SB_INTEGRATION_DB_CONNECTED__ = false;
    throw new Error(
      `Integration DB bootstrap failed: ${(error as Error).message}`
    );
  }
});

afterAll(async () => {
  if (!globalThis.__SB_INTEGRATION_DB_CONNECTED__) {
    return;
  }
  await runIntegrationTeardown();
  await disconnectPrisma();
});
