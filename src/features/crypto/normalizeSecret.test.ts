import { describe, it, expect } from "vitest";
import { normalizeSecret, validateSecret } from "@/features/crypto/normalizeSecret";

describe("normalizeSecret", () => {
  it("trims and normalizes", () => {
    expect(normalizeSecret("  青い月と白い猫  ")).toBe("青い月と白い猫|secret-room-v1");
  });

  it("lowercases and collapses spaces", () => {
    expect(normalizeSecret("Hello   World")).toBe("hello world|secret-room-v1");
  });
});

describe("validateSecret", () => {
  it("rejects empty", () => {
    expect(validateSecret("")).toBe("秘密の言葉を入力してください");
  });

  it("rejects short secrets", () => {
    expect(validateSecret("short")).toBe("秘密の言葉は8文字以上で入力してください");
  });

  it("rejects weak secrets", () => {
    expect(validateSecret("12345678")).toBe(
      "もう少し長く、推測されにくい言葉を使ってください",
    );
  });

  it("accepts valid secrets", () => {
    expect(validateSecret("青い月と白い猫の秘密")).toBeNull();
  });
});
