import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALT_ROOM_KEY,
  FAILURE_WINDOW_MS,
  clearAppLock,
  clearDummyPin,
  isDummyPinConfigured,
  setAppPin,
  setDummyPin,
  verifyAppPinDetailed,
} from "./lockStorage";

function installMemoryStorage(): void {
  const store = new Map<string, string>();
  const memory = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: memory,
    configurable: true,
  });
}

describe("lockStorage dummy pin", () => {
  beforeEach(() => {
    installMemoryStorage();
    clearAppLock();
  });

  it("unlocks decoy mode with the alternate pin and keeps the real pin separate", async () => {
    await setAppPin("0000");
    await setDummyPin("0001");
    expect(isDummyPinConfigured()).toBe(true);

    await expect(verifyAppPinDetailed("0000")).resolves.toMatchObject({
      ok: true,
      decoy: false,
    });
    await expect(verifyAppPinDetailed("0001")).resolves.toMatchObject({
      ok: true,
      decoy: true,
    });
    await expect(verifyAppPinDetailed("0002")).resolves.toMatchObject({ ok: false });
  });

  it("rejects a dummy pin that matches the real pin", async () => {
    await setAppPin("0000");
    await expect(setDummyPin("0000")).rejects.toThrow("いつものPINとは別の番号にしてください");
  });

  it("forgets the made-up room together with the alternate pin", async () => {
    await setAppPin("0000");
    await setDummyPin("0001");
    localStorage.setItem(ALT_ROOM_KEY, "{}");
    clearDummyPin();
    expect(localStorage.getItem(ALT_ROOM_KEY)).toBeNull();
    expect(isDummyPinConfigured()).toBe(false);
  });

  describe("lockout", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    async function failuresUntilLockout(interleavedPin: string | null): Promise<number> {
      for (let i = 1; i <= 20; i++) {
        const res = await verifyAppPinDetailed("9999");
        expect(res.ok).toBe(false);
        if (res.lockoutSeconds) return i;
        if (interleavedPin) {
          await expect(verifyAppPinDetailed(interleavedPin)).resolves.toMatchObject({ ok: true });
        }
      }
      return Infinity;
    }

    it("still locks after 5 wrong pins when the alternate pin is entered in between", async () => {
      await setAppPin("0000");
      await setDummyPin("0001");
      expect(await failuresUntilLockout("0001")).toBe(5);
    });

    it("treats both pins alike, so the counter does not reveal which one was entered", async () => {
      await setAppPin("0000");
      await setDummyPin("0001");
      expect(await failuresUntilLockout("0000")).toBe(5);
    });

    it("forgets failures once the window has passed", async () => {
      await setAppPin("0000");
      for (let i = 0; i < 4; i++) await verifyAppPinDetailed("9999");
      vi.setSystemTime(Date.now() + FAILURE_WINDOW_MS);
      await expect(verifyAppPinDetailed("9999")).resolves.toMatchObject({
        ok: false,
        remainingAttempts: 4,
      });
    });
  });
});
