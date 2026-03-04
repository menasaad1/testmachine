-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('owner', 'sales', 'merchant', 'customer');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('active', 'disabled');

-- CreateEnum
CREATE TYPE "AppScope" AS ENUM ('customer', 'ops');

-- CreateEnum
CREATE TYPE "WrapperStatus" AS ENUM ('UNUSED', 'USED', 'VOID');

-- CreateEnum
CREATE TYPE "RedeemTokenStatus" AS ENUM ('ACTIVE', 'USED', 'EXPIRED', 'CANCELED');

-- CreateEnum
CREATE TYPE "MachineStatus" AS ENUM ('online', 'offline', 'maintenance');

-- CreateEnum
CREATE TYPE "MachineEventType" AS ENUM ('HEARTBEAT', 'DISPENSE', 'STOCK', 'BOOT', 'FAULT', 'CMD_ACK');

-- CreateEnum
CREATE TYPE "MerchantTxType" AS ENUM ('TOPUP', 'REDEMPTION_DEBIT', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "CustomerLedgerType" AS ENUM ('WRAPPER_REDEEM', 'SPIN_REWARD', 'REDEEM_DEBIT', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "MachineLogType" AS ENUM ('REFILL', 'SERVICE');

-- CreateEnum
CREATE TYPE "CommandStatus" AS ENUM ('QUEUED', 'ACKED', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "RedemptionStatus" AS ENUM ('CONFIRMED', 'CANCELED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "phone_e164" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "display_name" TEXT,
    "status" "UserStatus" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "last_login_at" TIMESTAMP(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_challenges" (
    "id" UUID NOT NULL,
    "phone_e164" TEXT NOT NULL,
    "app_scope" "AppScope" NOT NULL,
    "otp_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "request_ip" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "rotated_from" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "machines" (
    "id" UUID NOT NULL,
    "machine_code" TEXT NOT NULL,
    "mqtt_client_id" TEXT NOT NULL,
    "status" "MachineStatus" NOT NULL DEFAULT 'offline',
    "capacity" INTEGER NOT NULL,
    "stock_current" INTEGER NOT NULL,
    "battery_mv" INTEGER,
    "firmware_version" TEXT,
    "sim_iccid" TEXT,
    "last_seen_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "machines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "machine_sales_assignments" (
    "id" UUID NOT NULL,
    "machine_id" UUID NOT NULL,
    "sales_user_id" UUID NOT NULL,
    "assigned_by_user_id" UUID NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unassigned_at" TIMESTAMP(3),

    CONSTRAINT "machine_sales_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "machine_telemetry_events" (
    "id" BIGSERIAL NOT NULL,
    "machine_id" UUID NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_ts" TIMESTAMP(3) NOT NULL,
    "ingested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "event_type" "MachineEventType" NOT NULL,
    "seq" INTEGER,
    "qos" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,

    CONSTRAINT "machine_telemetry_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "machine_state_snapshots" (
    "machine_id" UUID NOT NULL,
    "online" BOOLEAN NOT NULL DEFAULT false,
    "battery_mv" INTEGER,
    "rssi" INTEGER,
    "stock_current" INTEGER,
    "counter_total" INTEGER,
    "last_event_ts" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "machine_state_snapshots_pkey" PRIMARY KEY ("machine_id")
);

-- CreateTable
CREATE TABLE "machine_service_logs" (
    "id" UUID NOT NULL,
    "machine_id" UUID NOT NULL,
    "sales_user_id" UUID NOT NULL,
    "log_type" "MachineLogType" NOT NULL,
    "note" TEXT,
    "stock_before" INTEGER,
    "stock_after" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "machine_service_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "machine_commands" (
    "id" UUID NOT NULL,
    "machine_id" UUID NOT NULL,
    "cmd_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "issued_by_user_id" UUID NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "status" "CommandStatus" NOT NULL DEFAULT 'QUEUED',
    "acked_at" TIMESTAMP(3),

    CONSTRAINT "machine_commands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wrapper_code_batches" (
    "id" UUID NOT NULL,
    "batch_name" TEXT NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wrapper_code_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wrapper_codes" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "fallback_code_hash" TEXT,
    "status" "WrapperStatus" NOT NULL DEFAULT 'UNUSED',
    "redeemed_by_customer_id" UUID,
    "redeemed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wrapper_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_wallets" (
    "customer_id" UUID NOT NULL,
    "points_balance" INTEGER NOT NULL DEFAULT 0,
    "plays_balance" INTEGER NOT NULL DEFAULT 0,
    "lifetime_points_earned" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_wallets_pkey" PRIMARY KEY ("customer_id")
);

-- CreateTable
CREATE TABLE "customer_wallet_ledger" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "tx_type" "CustomerLedgerType" NOT NULL,
    "plays_delta" INTEGER NOT NULL DEFAULT 0,
    "points_delta" INTEGER NOT NULL DEFAULT 0,
    "ref_type" TEXT,
    "ref_id" TEXT,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_wallet_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_daily_stats" (
    "customer_id" UUID NOT NULL,
    "stat_date" DATE NOT NULL,
    "wrappers_redeemed_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_daily_stats_pkey" PRIMARY KEY ("customer_id","stat_date")
);

-- CreateTable
CREATE TABLE "wheel_configs" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "config_json" JSONB NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wheel_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wheel_spins" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "client_spin_id" TEXT NOT NULL,
    "wheel_config_version" INTEGER NOT NULL,
    "awarded_points" INTEGER NOT NULL,
    "plays_before" INTEGER NOT NULL,
    "plays_after" INTEGER NOT NULL,
    "unlocked_minigame_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wheel_spins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "minigame_unlocks" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "minigame_key" TEXT NOT NULL,
    "source_spin_id" UUID NOT NULL,
    "unlocked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "minigame_unlocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rewards" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "image_url" TEXT,
    "points_cost" INTEGER NOT NULL,
    "merchant_cost_minor" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rewards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_redeem_tokens" (
    "id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "reward_id" UUID NOT NULL,
    "points_cost_snapshot" INTEGER NOT NULL,
    "merchant_cost_snapshot_minor" INTEGER NOT NULL,
    "status" "RedeemTokenStatus" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "used_by_merchant_id" UUID,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_redeem_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchants" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "branch_name" TEXT NOT NULL,
    "branch_code" TEXT NOT NULL,
    "balance_minor" INTEGER NOT NULL DEFAULT 0,
    "status" "UserStatus" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "merchants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchant_balance_ledger" (
    "id" UUID NOT NULL,
    "merchant_id" UUID NOT NULL,
    "tx_type" "MerchantTxType" NOT NULL,
    "amount_delta_minor" INTEGER NOT NULL,
    "balance_after_minor" INTEGER NOT NULL,
    "ref_type" TEXT,
    "ref_id" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "merchant_balance_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "redemptions" (
    "id" UUID NOT NULL,
    "redeem_token_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "merchant_id" UUID NOT NULL,
    "reward_id" UUID NOT NULL,
    "points_debited" INTEGER NOT NULL,
    "merchant_cost_debited_minor" INTEGER NOT NULL,
    "confirmed_by_user_id" UUID NOT NULL,
    "confirmed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "RedemptionStatus" NOT NULL DEFAULT 'CONFIRMED',
    "idempotency_key" TEXT,

    CONSTRAINT "redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "actor_user_id" UUID,
    "actor_machine_id" UUID,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "request_id" TEXT,
    "ip" TEXT,
    "user_agent" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_e164_key" ON "users"("phone_e164");

-- CreateIndex
CREATE INDEX "users_role_status_idx" ON "users"("role", "status");

-- CreateIndex
CREATE INDEX "otp_challenges_phone_e164_created_at_idx" ON "otp_challenges"("phone_e164", "created_at" DESC);

-- CreateIndex
CREATE INDEX "otp_challenges_phone_e164_app_scope_expires_at_idx" ON "otp_challenges"("phone_e164", "app_scope", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_expires_at_idx" ON "refresh_tokens"("user_id", "expires_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "machines_machine_code_key" ON "machines"("machine_code");

-- CreateIndex
CREATE UNIQUE INDEX "machines_mqtt_client_id_key" ON "machines"("mqtt_client_id");

-- CreateIndex
CREATE INDEX "machines_last_seen_at_idx" ON "machines"("last_seen_at" DESC);

-- CreateIndex
CREATE INDEX "machines_status_last_seen_at_idx" ON "machines"("status", "last_seen_at" DESC);

-- CreateIndex
CREATE INDEX "machine_sales_assignments_sales_user_id_assigned_at_idx" ON "machine_sales_assignments"("sales_user_id", "assigned_at" DESC);

-- CreateIndex
CREATE INDEX "machine_sales_assignments_machine_id_assigned_at_idx" ON "machine_sales_assignments"("machine_id", "assigned_at" DESC);

-- CreateIndex
CREATE INDEX "machine_telemetry_events_machine_id_event_ts_idx" ON "machine_telemetry_events"("machine_id", "event_ts" DESC);

-- CreateIndex
CREATE INDEX "machine_telemetry_events_event_type_event_ts_idx" ON "machine_telemetry_events"("event_type", "event_ts" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "machine_telemetry_events_machine_id_event_id_key" ON "machine_telemetry_events"("machine_id", "event_id");

-- CreateIndex
CREATE INDEX "machine_state_snapshots_online_updated_at_idx" ON "machine_state_snapshots"("online", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "machine_service_logs_machine_id_created_at_idx" ON "machine_service_logs"("machine_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "machine_service_logs_sales_user_id_created_at_idx" ON "machine_service_logs"("sales_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "machine_commands_machine_id_status_issued_at_idx" ON "machine_commands"("machine_id", "status", "issued_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "wrapper_code_batches_batch_name_key" ON "wrapper_code_batches"("batch_name");

-- CreateIndex
CREATE UNIQUE INDEX "wrapper_codes_code_hash_key" ON "wrapper_codes"("code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "wrapper_codes_fallback_code_hash_key" ON "wrapper_codes"("fallback_code_hash");

-- CreateIndex
CREATE INDEX "wrapper_codes_status_idx" ON "wrapper_codes"("status");

-- CreateIndex
CREATE INDEX "wrapper_codes_redeemed_by_customer_id_redeemed_at_idx" ON "wrapper_codes"("redeemed_by_customer_id", "redeemed_at" DESC);

-- CreateIndex
CREATE INDEX "customer_wallet_ledger_customer_id_created_at_idx" ON "customer_wallet_ledger"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "customer_wallet_ledger_customer_id_tx_type_created_at_idx" ON "customer_wallet_ledger"("customer_id", "tx_type", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "customer_wallet_ledger_customer_id_idempotency_key_key" ON "customer_wallet_ledger"("customer_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "wheel_configs_version_key" ON "wheel_configs"("version");

-- CreateIndex
CREATE INDEX "wheel_spins_customer_id_created_at_idx" ON "wheel_spins"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "wheel_spins_customer_id_client_spin_id_key" ON "wheel_spins"("customer_id", "client_spin_id");

-- CreateIndex
CREATE UNIQUE INDEX "minigame_unlocks_customer_id_minigame_key_key" ON "minigame_unlocks"("customer_id", "minigame_key");

-- CreateIndex
CREATE INDEX "rewards_active_name_idx" ON "rewards"("active", "name");

-- CreateIndex
CREATE UNIQUE INDEX "customer_redeem_tokens_token_hash_key" ON "customer_redeem_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "customer_redeem_tokens_customer_id_status_expires_at_idx" ON "customer_redeem_tokens"("customer_id", "status", "expires_at" DESC);

-- CreateIndex
CREATE INDEX "customer_redeem_tokens_status_expires_at_idx" ON "customer_redeem_tokens"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "customer_redeem_tokens_customer_id_idempotency_key_key" ON "customer_redeem_tokens"("customer_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "merchants_user_id_key" ON "merchants"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "merchants_branch_code_key" ON "merchants"("branch_code");

-- CreateIndex
CREATE INDEX "merchants_status_idx" ON "merchants"("status");

-- CreateIndex
CREATE INDEX "merchant_balance_ledger_merchant_id_created_at_idx" ON "merchant_balance_ledger"("merchant_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "redemptions_redeem_token_id_key" ON "redemptions"("redeem_token_id");

-- CreateIndex
CREATE INDEX "redemptions_merchant_id_confirmed_at_idx" ON "redemptions"("merchant_id", "confirmed_at" DESC);

-- CreateIndex
CREATE INDEX "redemptions_customer_id_confirmed_at_idx" ON "redemptions"("customer_id", "confirmed_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "redemptions_merchant_id_idempotency_key_key" ON "redemptions"("merchant_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_sales_assignments" ADD CONSTRAINT "machine_sales_assignments_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_sales_assignments" ADD CONSTRAINT "machine_sales_assignments_sales_user_id_fkey" FOREIGN KEY ("sales_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_sales_assignments" ADD CONSTRAINT "machine_sales_assignments_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_telemetry_events" ADD CONSTRAINT "machine_telemetry_events_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_state_snapshots" ADD CONSTRAINT "machine_state_snapshots_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_service_logs" ADD CONSTRAINT "machine_service_logs_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_service_logs" ADD CONSTRAINT "machine_service_logs_sales_user_id_fkey" FOREIGN KEY ("sales_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_commands" ADD CONSTRAINT "machine_commands_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_commands" ADD CONSTRAINT "machine_commands_issued_by_user_id_fkey" FOREIGN KEY ("issued_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrapper_code_batches" ADD CONSTRAINT "wrapper_code_batches_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrapper_codes" ADD CONSTRAINT "wrapper_codes_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "wrapper_code_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wrapper_codes" ADD CONSTRAINT "wrapper_codes_redeemed_by_customer_id_fkey" FOREIGN KEY ("redeemed_by_customer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_wallets" ADD CONSTRAINT "customer_wallets_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_wallet_ledger" ADD CONSTRAINT "customer_wallet_ledger_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_wallets"("customer_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_daily_stats" ADD CONSTRAINT "customer_daily_stats_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wheel_configs" ADD CONSTRAINT "wheel_configs_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wheel_spins" ADD CONSTRAINT "wheel_spins_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_wallets"("customer_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wheel_spins" ADD CONSTRAINT "wheel_spins_wheel_config_version_fkey" FOREIGN KEY ("wheel_config_version") REFERENCES "wheel_configs"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "minigame_unlocks" ADD CONSTRAINT "minigame_unlocks_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "minigame_unlocks" ADD CONSTRAINT "minigame_unlocks_source_spin_id_fkey" FOREIGN KEY ("source_spin_id") REFERENCES "wheel_spins"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rewards" ADD CONSTRAINT "rewards_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rewards" ADD CONSTRAINT "rewards_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_redeem_tokens" ADD CONSTRAINT "customer_redeem_tokens_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_redeem_tokens" ADD CONSTRAINT "customer_redeem_tokens_reward_id_fkey" FOREIGN KEY ("reward_id") REFERENCES "rewards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_redeem_tokens" ADD CONSTRAINT "customer_redeem_tokens_used_by_merchant_id_fkey" FOREIGN KEY ("used_by_merchant_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchant_balance_ledger" ADD CONSTRAINT "merchant_balance_ledger_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchant_balance_ledger" ADD CONSTRAINT "merchant_balance_ledger_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_redeem_token_id_fkey" FOREIGN KEY ("redeem_token_id") REFERENCES "customer_redeem_tokens"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_reward_id_fkey" FOREIGN KEY ("reward_id") REFERENCES "rewards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_confirmed_by_user_id_fkey" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_machine_id_fkey" FOREIGN KEY ("actor_machine_id") REFERENCES "machines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

