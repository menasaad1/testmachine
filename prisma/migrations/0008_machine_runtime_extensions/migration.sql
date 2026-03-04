ALTER TABLE "machines"
  ADD COLUMN IF NOT EXISTS "battery_pct" INTEGER;

ALTER TABLE "machine_state_snapshots"
  ADD COLUMN IF NOT EXISTS "battery_pct" INTEGER,
  ADD COLUMN IF NOT EXISTS "counter_session" INTEGER,
  ADD COLUMN IF NOT EXISTS "screen_awake" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "proximity_active" BOOLEAN;

ALTER TABLE "machine_commands"
  ADD COLUMN IF NOT EXISTS "ack_status" TEXT,
  ADD COLUMN IF NOT EXISTS "ack_payload" JSONB;
