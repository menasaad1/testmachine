import { telemetryPayloadSchema } from "@/modules/telemetry/telemetry.schema";

describe("telemetryPayloadSchema", () => {
  it("accepts valid telemetry payload", () => {
    const parse = telemetryPayloadSchema.safeParse({
      schema_ver: "v2",
      event_id: "ev-123",
      event_ts: "2026-02-24T12:34:56Z",
      event_type: "HEARTBEAT"
    });
    expect(parse.success).toBe(true);
  });

  it("accepts v1 numeric event timestamp during migration window", () => {
    const parse = telemetryPayloadSchema.safeParse({
      schema_ver: "v1",
      event_id: "ev-456",
      event_ts: 123456,
      event_type: "LOCATION",
      gps: {
        lat: 30.123,
        lon: 31.456
      }
    });
    expect(parse.success).toBe(true);
  });

  it("rejects invalid event type", () => {
    const parse = telemetryPayloadSchema.safeParse({
      event_id: "ev-123",
      event_ts: "2026-02-24T12:34:56Z",
      event_type: "UNKNOWN"
    });
    expect(parse.success).toBe(false);
  });
});
