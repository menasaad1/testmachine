jest.mock("@/config/env", () => ({
  env: {
    APP_ROLE: "worker",
    CONNECTIVITY_EVALUATOR_INTERVAL_SEC: 60,
    CONNECTIVITY_EVALUATOR_BATCH_SIZE: 10,
    MACHINE_OFFLINE_MIN_SEC: 600
  }
}));

import { ConnectivityEvaluatorService } from "./connectivity-evaluator.service";

describe("ConnectivityEvaluatorService", () => {
  it("processes machines in cursor batches", async () => {
    const now = new Date();
    const firstBatch = Array.from({ length: 10 }, (_, index) => ({
      id: `machine-${index + 1}`,
      status: "online",
      connectionState: "online",
      lastHeartbeatAt: now,
      heartbeatIntervalSec: 300
    }));
    const machineFindMany = jest
      .fn()
      .mockResolvedValueOnce(firstBatch)
      .mockResolvedValueOnce([
        {
          id: "machine-11",
          status: "online",
          connectionState: "online",
          lastHeartbeatAt: now,
          heartbeatIntervalSec: 300
        }
      ])
      .mockResolvedValueOnce([]);

    const snapshotUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new ConnectivityEvaluatorService({
      machine: {
        findMany: machineFindMany
      },
      machineStateSnapshot: {
        updateMany: snapshotUpdateMany
      },
      $transaction: jest.fn()
    } as never);

    await service.evaluate();

    expect(machineFindMany).toHaveBeenCalledTimes(2);
    expect(machineFindMany.mock.calls[0][0]).toMatchObject({
      take: 10,
      orderBy: {
        id: "asc"
      }
    });
    expect(machineFindMany.mock.calls[1][0]).toMatchObject({
      take: 10,
      cursor: {
        id: "machine-10"
      },
      skip: 1
    });
    expect(snapshotUpdateMany).toHaveBeenCalledTimes(11);
  });
});
