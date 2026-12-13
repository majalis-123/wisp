import { describe, it, expect } from "vitest";
import { deriveKeys } from "@/features/crypto/deriveKeys";
import {
  clearActiveSession,
  loadActiveSession,
  saveActiveSession,
  type SessionStoreAdapter,
} from "./sessionStorage";

function createMemoryAdapter(): SessionStoreAdapter {
  let slot: Awaited<ReturnType<SessionStoreAdapter["get"]>> = null;
  return {
    async get() {
      return slot;
    },
    async put(record) {
      slot = record;
    },
    async del() {
      slot = null;
    },
  };
}

describe("sessionStorage", () => {
  it("persists, restores, and clears an active session with non-extractable CryptoKey", async () => {
    const adapter = createMemoryAdapter();
    const keys = await deriveKeys("autumn-harbor-quiet-lantern");
    expect(keys.contentEncryptionKey.extractable).toBe(false);

    await saveActiveSession(
      {
        roomLocator: keys.roomLocator,
        admissionVerifier: keys.admissionVerifier,
        participantId: "participant-device-android-1",
        contentEncryptionKey: keys.contentEncryptionKey,
      },
      adapter,
    );

    const restored = await loadActiveSession(adapter);
    expect(restored).not.toBeNull();
    expect(restored?.roomLocator).toBe(keys.roomLocator);
    expect(restored?.admissionVerifier).toBe(keys.admissionVerifier);
    expect(restored?.participantId).toBe("participant-device-android-1");
    expect(restored?.contentEncryptionKey).toBe(keys.contentEncryptionKey);

    await clearActiveSession(adapter);
    expect(await loadActiveSession(adapter)).toBeNull();
  });

  it("returns null for malformed stored records", async () => {
    const badAdapter: SessionStoreAdapter = {
      async get() {
        return {
          roomLocator: "abc",
          admissionVerifier: "",
          participantId: "p1",
          contentEncryptionKey: {} as CryptoKey,
          savedAt: Date.now(),
        };
      },
      async put() {},
      async del() {},
    };

    expect(await loadActiveSession(badAdapter)).toBeNull();
  });

  it("gracefully handles missing IndexedDB in node environment", async () => {
    expect(await loadActiveSession()).toBeNull();
    await expect(clearActiveSession()).resolves.toBeUndefined();
  });
});
