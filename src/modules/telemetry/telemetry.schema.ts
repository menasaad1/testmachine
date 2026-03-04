import { z } from "zod";

export const telemetryPayloadSchema = z.object({
  schema_ver: z.enum(["v1", "v2"]).optional(),
  event_id: z.string().min(6),
  event_ts: z.union([z.string().datetime(), z.number().int().nonnegative()]),
  seq: z.number().int().nonnegative().optional(),
  event_type: z.enum(["HEARTBEAT", "DISPENSE", "STOCK", "BOOT", "FAULT", "CMD_ACK", "LOCATION"]),
  fw_version: z.string().optional(),
  battery_mv: z.number().int().nonnegative().optional(),
  battery_pct: z.number().int().min(0).max(100).optional(),
  rssi: z.number().int().optional(),
  capacity: z.number().int().positive().optional(),
  stock_current: z.number().int().nonnegative().optional(),
  dispense_counter_total: z.number().int().nonnegative().optional(),
  dispense_counter_session: z.number().int().nonnegative().optional(),
  dispense_delta: z.number().int().optional(),
  screen_awake: z.boolean().optional(),
  proximity_active: z.boolean().optional(),
  cmd_id: z.string().optional(),
  cmd_ack: z
    .object({
      cmd_id: z.string().optional(),
      status: z.string().optional()
    })
    .optional(),
  gps: z
    .object({
      lat: z.number(),
      lon: z.number(),
      accuracy_m: z.number().nonnegative().optional(),
      fix_ts: z.string().datetime().optional()
    })
    .optional(),
  net: z
    .object({
      attached: z.boolean().optional(),
      rat: z.string().optional(),
      operator: z.string().optional()
    })
    .optional(),
  diag: z
    .object({
      fault_code: z.string().optional(),
      reset_reason: z.string().optional()
    })
    .optional(),
  errors: z
    .array(
      z.object({
        code: z.string(),
        message: z.string()
      })
    )
    .optional()
});

export type TelemetryPayload = z.infer<typeof telemetryPayloadSchema>;
