import { HttpException } from "@nestjs/common";

jest.mock("@/infra/mqtt/mqtt.service", () => ({
  MqttService: class MqttServiceMock {}
}));
jest.mock("@/modules/auth/auth.service", () => ({
  AuthService: class AuthServiceMock {}
}));

import { OperationsService } from "@/modules/operations/operations.service";
import { ERROR_CODES } from "@/shared/constants";
import { getPrismaClient } from "./helpers/db";
import { seedOwner } from "./helpers/seed";

function extractErrorCode(error: unknown): string {
  if (error instanceof HttpException) {
    const payload = error.getResponse();
    if (typeof payload === "object" && payload !== null && "code" in payload) {
      return String((payload as Record<string, unknown>).code);
    }
  }
  return "UNKNOWN";
}

describe("wrapper batch management", () => {
  it("creates wrapper batch and lists codes", async () => {
    const prisma = getPrismaClient();
    const owner = await seedOwner(prisma);

    const operationsService = new OperationsService(
      prisma as never,
      { publishCommand: async () => undefined } as never,
      { generateShortWsToken: () => "noop" } as never,
      { client: { del: async () => 0 } } as never
    );

    const created = await operationsService.createWrapperBatch(owner.id, {
      batch_name: "Launch Batch 01",
      notes: "Initial launch wrappers",
      wrapper_codes: ["WRAP-LAUNCH-0001", "WRAP-LAUNCH-0002"]
    });
    expect(created.inserted_codes_count).toBe(2);

    const batches = await operationsService.listWrapperBatches(undefined, 10);
    expect(batches.items.length).toBeGreaterThan(0);
    expect(batches.items[0].batch_name).toBe("Launch Batch 01");
    expect(batches.items[0].wrapper_codes_count).toBe(2);

    const listedCodes = await operationsService.listWrapperBatchCodes(created.batch_id, undefined, 10);
    expect(listedCodes.batch.total_codes).toBe(2);
    expect(listedCodes.items).toHaveLength(2);
  });

  it("rejects duplicate wrapper codes in payload", async () => {
    const prisma = getPrismaClient();
    const owner = await seedOwner(prisma);

    const operationsService = new OperationsService(
      prisma as never,
      { publishCommand: async () => undefined } as never,
      { generateShortWsToken: () => "noop" } as never,
      { client: { del: async () => 0 } } as never
    );

    let rejectedCode = "UNKNOWN";
    try {
      await operationsService.createWrapperBatch(owner.id, {
        batch_name: "Invalid Duplicate Payload",
        wrapper_codes: ["WRAP-DUP-0001", "WRAP-DUP-0001"]
      });
    } catch (error) {
      rejectedCode = extractErrorCode(error);
    }

    expect(rejectedCode).toBe(ERROR_CODES.validation);
  });
});
