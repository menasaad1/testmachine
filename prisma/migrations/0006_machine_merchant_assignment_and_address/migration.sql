-- Add merchant address + active merchant assignment per machine.

ALTER TABLE "merchants"
  ADD COLUMN IF NOT EXISTS "address_text" TEXT;

CREATE TABLE IF NOT EXISTS "machine_merchant_assignments" (
  "id" UUID NOT NULL,
  "machine_id" UUID NOT NULL,
  "merchant_id" UUID NOT NULL,
  "assigned_by_user_id" UUID NOT NULL,
  "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "unassigned_at" TIMESTAMP(3),
  CONSTRAINT "machine_merchant_assignments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "machine_merchant_assignments_merchant_id_assigned_at_idx"
ON "machine_merchant_assignments"("merchant_id", "assigned_at" DESC);

CREATE INDEX IF NOT EXISTS "machine_merchant_assignments_machine_id_assigned_at_idx"
ON "machine_merchant_assignments"("machine_id", "assigned_at" DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'machine_merchant_assignments_machine_id_fkey'
  ) THEN
    ALTER TABLE "machine_merchant_assignments"
    ADD CONSTRAINT "machine_merchant_assignments_machine_id_fkey"
    FOREIGN KEY ("machine_id") REFERENCES "machines"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'machine_merchant_assignments_merchant_id_fkey'
  ) THEN
    ALTER TABLE "machine_merchant_assignments"
    ADD CONSTRAINT "machine_merchant_assignments_merchant_id_fkey"
    FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'machine_merchant_assignments_assigned_by_user_id_fkey'
  ) THEN
    ALTER TABLE "machine_merchant_assignments"
    ADD CONSTRAINT "machine_merchant_assignments_assigned_by_user_id_fkey"
    FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

WITH ranked_active AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "machine_id"
      ORDER BY "assigned_at" DESC, "id" DESC
    ) AS row_num
  FROM "machine_merchant_assignments"
  WHERE "unassigned_at" IS NULL
)
UPDATE "machine_merchant_assignments" assignment_row
SET "unassigned_at" = CURRENT_TIMESTAMP
FROM ranked_active ranked
WHERE assignment_row."id" = ranked."id"
  AND ranked.row_num > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "machine_merchant_assignments_machine_active_unique"
ON "machine_merchant_assignments"("machine_id")
WHERE "unassigned_at" IS NULL;
