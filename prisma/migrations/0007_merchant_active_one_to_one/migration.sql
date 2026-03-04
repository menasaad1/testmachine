-- Enforce exactly one active machine assignment per active merchant.

WITH ranked_active AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "merchant_id"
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

CREATE UNIQUE INDEX IF NOT EXISTS "machine_merchant_assignments_merchant_active_unique"
ON "machine_merchant_assignments"("merchant_id")
WHERE "unassigned_at" IS NULL;

UPDATE "merchants" merchant_row
SET
  "status" = 'disabled',
  "updated_at" = CURRENT_TIMESTAMP
WHERE merchant_row."status" = 'active'
  AND NOT EXISTS (
    SELECT 1
    FROM "machine_merchant_assignments" assignment_row
    WHERE assignment_row."merchant_id" = merchant_row."id"
      AND assignment_row."unassigned_at" IS NULL
  );

UPDATE "users" user_row
SET
  "status" = 'disabled',
  "updated_at" = CURRENT_TIMESTAMP
FROM "merchants" merchant_row
WHERE merchant_row."status" = 'disabled'
  AND merchant_row."user_id" = user_row."id"
  AND user_row."status" <> 'disabled';
