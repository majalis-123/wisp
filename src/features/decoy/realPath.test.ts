import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("sessionStorage", {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
});

/** A reload runs the module again on the same tab storage. */
async function reload() {
  vi.resetModules();
  return import("./realPath");
}

describe("realPath", () => {
  beforeEach(() => store.clear());

  it("has nothing to restore when the decoy was never open", async () => {
    const path = await reload();
    expect(path.isRealPathKept()).toBe(false);
    expect(path.pathToRestore("/closed")).toBeNull();
  });

  it("keeps the real address, not the ones the decoy moves to", async () => {
    const path = await reload();
    path.keepRealPath("/room");
    path.keepRealPath("/closed");
    expect(path.pathToRestore("/closed")).toBe("/room");
    expect(path.pathToRestore("/room")).toBeNull();
  });

  it("still knows the real address after a reload", async () => {
    (await reload()).keepRealPath("/pair/join?token=abc");
    const path = await reload();
    expect(path.pathToRestore("/")).toBe("/pair/join?token=abc");
    expect(path.pathToRestore("/pair/join")).toBeNull();
  });

  it.each([
    ["//", "/"],
    ["/room//", "/room/"],
    ["//pair//join?token=a//b", "/pair/join?token=a//b"],
  ])("keeps %s the way the router will arrive at it", async (opened, arrived) => {
    const path = await reload();
    path.keepRealPath(opened);
    expect(path.pathToRestore("/closed")).toBe(arrived);
    expect(path.pathToRestore(arrived.split("?")[0])).toBeNull();
  });

  it("forgets it once the real app is back", async () => {
    const path = await reload();
    path.keepRealPath("/room");
    path.forgetRealPath();
    expect(path.pathToRestore("/")).toBeNull();
    expect((await reload()).isRealPathKept()).toBe(false);
  });
});
