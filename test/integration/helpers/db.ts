import { PrismaClient } from "@prisma/client";

const ALLOWED_DB_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "postgres", "db"]);

let prismaSingleton: PrismaClient | null = null;
let integrationEnvApplied = false;

function assertSafeDatabaseUrl(urlValue: string): void {
  let parsed: URL;
  try {
    parsed = new URL(urlValue);
  } catch (error) {
    throw new Error(`DATABASE_URL_TEST is not a valid URL: ${(error as Error).message}`);
  }

  const dbName = parsed.pathname.replace(/^\//, "");
  if (!dbName || !dbName.toLowerCase().includes("test")) {
    throw new Error(
      "DATABASE_URL_TEST must point to a test database name that contains 'test'."
    );
  }

  if (!ALLOWED_DB_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `DATABASE_URL_TEST host '${parsed.hostname}' is not allowed. Use localhost/127.0.0.1 or CI service host (postgres/db).`
    );
  }
}

function normalizeDbUrl(rawValue: string): string {
  const parsed = new URL(rawValue);
  parsed.hash = "";
  return parsed.toString();
}

export function getIntegrationDatabaseUrl(): string {
  const value = process.env.DATABASE_URL_TEST;
  if (!value) {
    throw new Error(
      "DATABASE_URL_TEST is required for integration tests. Refusing to run against non-test database."
    );
  }

  const runtimeDatabaseUrl = process.env.DATABASE_URL;
  if (
    runtimeDatabaseUrl &&
    !integrationEnvApplied &&
    normalizeDbUrl(runtimeDatabaseUrl) === normalizeDbUrl(value)
  ) {
    throw new Error("DATABASE_URL_TEST must not be equal to DATABASE_URL.");
  }

  assertSafeDatabaseUrl(value);
  return value;
}

export function applyIntegrationEnv(): void {
  if (integrationEnvApplied) {
    return;
  }

  const integrationDbUrl = getIntegrationDatabaseUrl();
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = integrationDbUrl;

  process.env.REDIS_URL ??= "redis://:change_me@localhost:6379/0";
  process.env.JWT_ACCESS_SECRET ??= "integration_access_secret_12345";
  process.env.JWT_REFRESH_SECRET ??= "integration_refresh_secret_12345";
  process.env.OTP_PROVIDER ??= "mock";
  process.env.MQTT_URL ??= "mqtt://localhost:1883";
  process.env.MQTT_INGEST_USERNAME ??= "integration_ingest";
  process.env.MQTT_INGEST_PASSWORD ??= "integration_ingest_password";
  process.env.MQTT_COMMAND_USERNAME ??= "integration_command";
  process.env.MQTT_COMMAND_PASSWORD ??= "integration_command_password";

  integrationEnvApplied = true;
}

export function getPrismaClient(): PrismaClient {
  applyIntegrationEnv();
  if (!prismaSingleton) {
    prismaSingleton = new PrismaClient({
      datasources: {
        db: {
          url: process.env.DATABASE_URL
        }
      }
    });
  }
  return prismaSingleton;
}

export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename <> '_prisma_migrations'
  `;

  if (tables.length === 0) {
    return;
  }

  const tableList = tables
    .map((table) => `"${table.tablename.replaceAll("\"", "\"\"")}"`)
    .join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE;`);
}

export async function disconnectPrisma(): Promise<void> {
  if (!prismaSingleton) {
    return;
  }
  await prismaSingleton.$disconnect();
  prismaSingleton = null;
  integrationEnvApplied = false;
}
