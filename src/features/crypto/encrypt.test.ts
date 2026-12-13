import { describe, it, expect } from "vitest";
import { encryptEvent, decryptEvent } from "@/features/crypto/encrypt";
import type { RoomEvent } from "@/types/protocol";

async function createTestKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

describe("encrypt", () => {
  it("encrypts and decrypts events", async () => {
    const key = await createTestKey();
    const event: RoomEvent = { type: "message", id: "1", text: "hello", x: 0.5, y: 0.5 };
    const ctx = { roomLocator: "test-room", sessionId: "session-1", sequence: 1 };

    const encrypted = await encryptEvent(key, event, ctx);
    const decrypted = await decryptEvent(key, encrypted, ctx, "message");

    expect(decrypted).toEqual(event);
  });

  it("rejects tampered ciphertext", async () => {
    const key = await createTestKey();
    const event: RoomEvent = { type: "message", id: "1", text: "hello", x: 0.5, y: 0.5 };
    const ctx = { roomLocator: "test-room", sessionId: "session-1", sequence: 1 };

    const encrypted = await encryptEvent(key, event, ctx);
    const tampered = { ...encrypted, ciphertext: encrypted.ciphertext.slice(0, -2) + "XX" };
    const decrypted = await decryptEvent(key, tampered, ctx, "message");

    expect(decrypted).toBeNull();
  });

  it("rejects AAD mismatch", async () => {
    const key = await createTestKey();
    const event: RoomEvent = { type: "message", id: "1", text: "hello", x: 0.5, y: 0.5 };
    const ctx = { roomLocator: "test-room", sessionId: "session-1", sequence: 1 };

    const encrypted = await encryptEvent(key, event, ctx);
    const wrongCtx = { ...ctx, sequence: 2 };
    const decrypted = await decryptEvent(key, encrypted, wrongCtx, "message");

    expect(decrypted).toBeNull();
  });
});
