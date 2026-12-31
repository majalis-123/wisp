import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAppLock,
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
});
