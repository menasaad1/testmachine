import { pickWheelOutcome } from "@/modules/customer/wheel.util";

describe("pickWheelOutcome", () => {
  it("returns fallback when config missing outcomes", () => {
    const outcome = pickWheelOutcome({});
    expect(outcome.points).toBe(5);
  });

  it("selects weighted outcomes deterministically with mocked random", () => {
    const randomSpy = jest.spyOn(Math, "random").mockReturnValue(0.95);
    const outcome = pickWheelOutcome({
      outcomes: [
        { points: 5, weight: 90 },
        { points: 50, weight: 10, minigameKey: "tap_rush" }
      ]
    });
    expect(outcome.points).toBe(50);
    expect(outcome.minigameKey).toBe("tap_rush");
    randomSpy.mockRestore();
  });
});
