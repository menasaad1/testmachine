-- Enforce one active sales assignment per machine.

WITH ranked_active AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "machine_id"
      ORDER BY "assigned_at" DESC, "id" DESC
    ) AS row_num
  FROM "machine_sales_assignments"
  WHERE "unassigned_at" IS NULL
)
UPDATE "machine_sales_assignments" assignment_row
SET "unassigned_at" = CURRENT_TIMESTAMP
FROM ranked_active ranked
WHERE assignment_row."id" = ranked."id"
  AND ranked.row_num > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "machine_sales_assignments_machine_active_unique"
ON "machine_sales_assignments"("machine_id")
WHERE "unassigned_at" IS NULL;
