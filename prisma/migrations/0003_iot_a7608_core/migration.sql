-- IoT contract and observability expansion for integrated A7608 boards.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ConnectionState') THEN
    CREATE TYPE "ConnectionState" AS ENUM ('online', 'degraded', 'offline', 'unknown');
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'MachineEventType') THEN
    BEGIN
      ALTER TYPE "MachineEventType" ADD VALUE IF NOT EXISTS 'LOCATION';
    EXCEPTION
      WHEN duplicate_object THEN
        NULL;
    END;
  END IF;
END $$;

ALTER TABLE "machines"
  ADD COLUMN IF NOT EXISTS "connection_state" "ConnectionState" NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS "hardware_model" TEXT,
  ADD COLUMN IF NOT EXISTS "board_variant" TEXT,
  ADD COLUMN IF NOT EXISTS "last_heartbeat_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "last_disconnect_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "heartbeat_interval_sec" INTEGER NOT NULL DEFAULT 300;

UPDATE "machines"
SET "connection_state" = CASE
  WHEN "status" = 'online' THEN 'online'::"ConnectionState"
  ELSE 'offline'::"ConnectionState"
END
WHERE "connection_state" = 'unknown';

CREATE INDEX IF NOT EXISTS "machines_connection_state_last_seen_at_idx"
ON "machines"("connection_state", "last_seen_at" DESC);

ALTER TABLE "machine_telemetry_events"
  ADD COLUMN IF NOT EXISTS "schema_version" TEXT;

ALTER TABLE "machine_state_snapshots"
  ADD COLUMN IF NOT EXISTS "connection_state" "ConnectionState" NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS "gps_lat" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "gps_lon" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "gps_accuracy_m" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "gps_fix_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "maps_url" TEXT,
  ADD COLUMN IF NOT EXISTS "heartbeat_interval_sec" INTEGER,
  ADD COLUMN IF NOT EXISTS "connection_score" INTEGER;

UPDATE "machine_state_snapshots"
SET "connection_state" = CASE
  WHEN "online" = true THEN 'online'::"ConnectionState"
  ELSE 'offline'::"ConnectionState"
END
WHERE "connection_state" = 'unknown';

CREATE INDEX IF NOT EXISTS "machine_state_snapshots_connection_state_updated_at_idx"
ON "machine_state_snapshots"("connection_state", "updated_at" DESC);

CREATE TABLE IF NOT EXISTS "machine_location_history" (
  "id" BIGSERIAL PRIMARY KEY,
  "machine_id" UUID NOT NULL,
  "event_ts" TIMESTAMP(3) NOT NULL,
  "lat" DOUBLE PRECISION NOT NULL,
  "lon" DOUBLE PRECISION NOT NULL,
  "accuracy_m" DOUBLE PRECISION,
  "source" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "machine_location_history_machine_id_fkey"
    FOREIGN KEY ("machine_id") REFERENCES "machines"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "machine_location_history_machine_id_event_ts_idx"
ON "machine_location_history"("machine_id", "event_ts" DESC);

CREATE INDEX IF NOT EXISTS "machine_location_history_event_ts_idx"
ON "machine_location_history"("event_ts" DESC);

CREATE TABLE IF NOT EXISTS "machine_connectivity_events" (
  "id" BIGSERIAL PRIMARY KEY,
  "machine_id" UUID NOT NULL,
  "from_state" "ConnectionState",
  "to_state" "ConnectionState" NOT NULL,
  "reason" TEXT NOT NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "machine_connectivity_events_machine_id_fkey"
    FOREIGN KEY ("machine_id") REFERENCES "machines"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "machine_connectivity_events_machine_id_occurred_at_idx"
ON "machine_connectivity_events"("machine_id", "occurred_at" DESC);

CREATE INDEX IF NOT EXISTS "machine_connectivity_events_to_state_occurred_at_idx"
ON "machine_connectivity_events"("to_state", "occurred_at" DESC);

