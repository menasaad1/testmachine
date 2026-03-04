import { z } from "zod";

const booleanFromString = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

function hasWildcardCors(corsOrigins: string): boolean {
  return corsOrigins
    .split(",")
    .map((item) => item.trim())
    .some((origin) => origin.includes("*"));
}

function looksLikePlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    normalized.length === 0 ||
    normalized.includes("change_me") ||
    normalized.includes("replace_me")
  );
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().default(3000),
    APP_ROLE: z.enum(["api", "worker"]).default("api"),

    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),

    JWT_ACCESS_SECRET: z.string().min(16),
    JWT_REFRESH_SECRET: z.string().min(16),
    JWT_ACCESS_EXPIRES_SEC: z.coerce.number().default(900),
    JWT_REFRESH_EXPIRES_SEC: z.coerce.number().default(2592000),
    OPS_PASSWORD_MIN_LENGTH: z.coerce.number().default(10),
    AUTH_LOGIN_MAX_FAILS: z.coerce.number().default(5),
    AUTH_LOGIN_FAIL_WINDOW_SEC: z.coerce.number().default(900),
    AUTH_LOGIN_LOCK_SEC: z.coerce.number().default(900),
    PASSWORD_RESET_TOKEN_TTL_SEC: z.coerce.number().default(600),
    OPS_PASSWORD_RESET_URL_BASE: z.string().default("https://ops.smartbiscuit.local/reset-password"),

    INTERNAL_API_KEY: z.string().min(16).default("dev_internal_key_change_me"),

    OTP_PROVIDER: z.enum(["mock", "twilio"]).default("mock"),
    ALLOW_DEBUG_OTP: booleanFromString.default("false"),
    OTP_CODE_TTL_SEC: z.coerce.number().default(300),
    OTP_MAX_ATTEMPTS: z.coerce.number().default(5),
    TOKEN_CLEANUP_INTERVAL_SEC: z.coerce.number().default(3600),
    OPS_POLICY_CACHE_TTL_SEC: z.coerce.number().default(300),

    TWILIO_ACCOUNT_SID: z.string().optional(),
    TWILIO_AUTH_TOKEN: z.string().optional(),
    TWILIO_FROM: z.string().optional(),
    TWILIO_MESSAGING_SERVICE_SID: z.string().optional(),

    SMTP_HOST: z.string().default("localhost"),
    SMTP_PORT: z.coerce.number().default(1025),
    SMTP_SECURE: booleanFromString.default("false"),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    SMTP_FROM: z.string().default("no-reply@smart-biscuit.local"),

    MQTT_URL: z.string().min(1),
    MQTT_INGEST_USERNAME: z.string().min(1),
    MQTT_INGEST_PASSWORD: z.string().min(1),
    MQTT_COMMAND_USERNAME: z.string().min(1),
    MQTT_COMMAND_PASSWORD: z.string().min(1),
    MQTT_CLIENT_ID_API: z.string().default("sb_backend_api"),
    MQTT_CLIENT_ID_WORKER: z.string().default("sb_backend_worker"),
    MQTT_V1_CMD_ENABLED: booleanFromString.default("false"),
    MQTT_V1_INGEST_ENABLED: booleanFromString.default("false"),
    TELEMETRY_V1_GRACE_UNTIL: z.string().datetime().default("2026-03-27T00:00:00Z"),
    CONNECTIVITY_EVALUATOR_INTERVAL_SEC: z.coerce.number().default(60),
    CONNECTIVITY_EVALUATOR_BATCH_SIZE: z.coerce.number().default(100),
    MACHINE_OFFLINE_MIN_SEC: z.coerce.number().default(600),

    RATE_LIMIT_TTL_SEC: z.coerce.number().default(60),
    RATE_LIMIT_LIMIT: z.coerce.number().default(120),
    CORS_ALLOWED_ORIGINS: z
      .string()
      .default("http://localhost:*,http://127.0.0.1:*,http://10.*.*.*:*,http://172.*.*.*:*,http://192.168.*.*:*"),
    TRIAL_DISABLE_CUSTOMER_APP: booleanFromString.default("false")
  })
  .superRefine((value, context) => {
    if (value.OTP_PROVIDER === "twilio") {
      if (!value.TWILIO_ACCOUNT_SID || !value.TWILIO_AUTH_TOKEN) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are required when OTP_PROVIDER=twilio."
        });
      }
      if (!value.TWILIO_FROM && !value.TWILIO_MESSAGING_SERVICE_SID) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "Either TWILIO_FROM or TWILIO_MESSAGING_SERVICE_SID is required when OTP_PROVIDER=twilio."
        });
      }
    }

    if (value.NODE_ENV !== "production") {
      return;
    }

    if (value.OTP_PROVIDER === "mock") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "OTP_PROVIDER=mock is forbidden in production."
      });
    }

    if (value.ALLOW_DEBUG_OTP) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "ALLOW_DEBUG_OTP=true is forbidden in production."
      });
    }

    if (hasWildcardCors(value.CORS_ALLOWED_ORIGINS)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "CORS_ALLOWED_ORIGINS must not contain wildcard values in production."
      });
    }

    if (looksLikePlaceholder(value.INTERNAL_API_KEY)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "INTERNAL_API_KEY must be non-placeholder in production."
      });
    }

    if (value.MQTT_V1_CMD_ENABLED) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "MQTT_V1_CMD_ENABLED=true is forbidden in production hard-cutover mode."
      });
    }

    if (value.MQTT_V1_INGEST_ENABLED) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "MQTT_V1_INGEST_ENABLED=true is forbidden in production hard-cutover mode."
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export const env: Env = envSchema.parse(process.env);
