import { describe, expect, it } from "vitest";
import { isUserSeek, shouldShareReport, syncCommands } from "./sync";

const videoId = "dQw4w9WgXcQ";
const funcs = (playing: boolean, hasPlayed: boolean) =>
  syncCommands({ videoId, playing, time: 12 }, hasPlayed).map((c) => c.func);

describe("syncCommands", () => {
  it("never seeks or pauses a player that has not played yet", () => {
    expect(syncCommands({ videoId, playing: false, time: 0 }, false)).toEqual([
      { func: "cueVideoById", args: [videoId, 0] },
    ]);
    expect(syncCommands({ videoId, playing: false, time: 60 }, false)).toEqual([
      { func: "cueVideoById", args: [videoId, 60] },
    ]);
  });

  it("seeks before playing or pausing otherwise", () => {
    expect(funcs(false, true)).toEqual(["seekTo", "pauseVideo"]);
    expect(funcs(true, true)).toEqual(["seekTo", "playVideo"]);
    expect(funcs(true, false)).toEqual(["seekTo", "playVideo"]);
  });
});

describe("isUserSeek", () => {
  it("ignores normal playback and stalls", () => {
    expect(isUserSeek(30, 31, 1, [])).toBe(false);
    expect(isUserSeek(30, 30, 8, [])).toBe(false);
  });

  it("detects jumps in both directions, also while paused", () => {
    expect(isUserSeek(30, 60, 1, [])).toBe(true);
    expect(isUserSeek(30, 10, 1, [])).toBe(true);
    expect(isUserSeek(30, 35, 0, [])).toBe(true);
  });

  it("ignores jumps the app asked for", () => {
    expect(isUserSeek(30, 42.2, 1, [42])).toBe(false);
    expect(isUserSeek(30, 60, 1, [42])).toBe(true);
  });
});

describe("shouldShareReport", () => {
  const session = { playing: true, time: 42 };

  it("does not pull the peer back when this player merely lags", () => {
    expect(shouldShareReport({ playing: true, time: 30 }, session, false)).toBe(false);
  });

  it("shares seeks, and play or pause at any time", () => {
    expect(shouldShareReport({ playing: true, time: 30 }, session, true)).toBe(true);
    expect(shouldShareReport({ playing: true, time: 41 }, session, true)).toBe(false);
    expect(shouldShareReport({ playing: false, time: 42 }, session, false)).toBe(true);
    expect(shouldShareReport({ playing: true, time: 0 }, { playing: false, time: 0 }, false)).toBe(true);
  });
});
