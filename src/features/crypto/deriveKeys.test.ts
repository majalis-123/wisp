import { describe, it, expect } from "vitest";
import { deriveKeys } from "@/features/crypto/deriveKeys";

describe("deriveKeys", () => {
  it("produces deterministic keys for same secret", async () => {
    const a = await deriveKeys("テスト用の秘密の言葉です");
    const b = await deriveKeys("テスト用の秘密の言葉です");
    expect(a.roomLocator).toBe(b.roomLocator);
    expect(a.admissionVerifier).toBe(b.admissionVerifier);
  });

  it("produces different keys for different secrets", async () => {
    const a = await deriveKeys("テスト用の秘密の言葉です");
    const b = await deriveKeys("別の秘密の言葉ですよ");
    expect(a.roomLocator).not.toBe(b.roomLocator);
    expect(a.admissionVerifier).not.toBe(b.admissionVerifier);
  });
});
