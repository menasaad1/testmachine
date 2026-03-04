import { sha256 } from "@/shared/hash.util";

describe("sha256", () => {
  it("creates deterministic hash", () => {
    const a = sha256("abc123");
    const b = sha256("abc123");
    expect(a).toBe(b);
  });

  it("changes output when input changes", () => {
    const a = sha256("abc123");
    const b = sha256("abc124");
    expect(a).not.toBe(b);
  });
});

