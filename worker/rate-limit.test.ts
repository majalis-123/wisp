import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  MAX_RATE_LIMIT_BUCKETS,
  checkIpRateLimit,
  checkRoomRateLimit,
  clearRateLimitBuckets,
  getRateLimitBucketSizes,
} from "./rate-limit";

describe("rate-limit", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    clearRateLimitBuckets();
  });

  afterEach(() => {
    clearRateLimitBuckets();
    vi.useRealTimers();
  });

  it("caps bucket map size under key rotation and evicts expired buckets", () => {
    for (let i = 0; i < MAX_RATE_LIMIT_BUCKETS + 250; i++) {
      expect(checkIpRateLimit(`198.51.100.${i}`)).toBe(true);
    }
    expect(getRateLimitBucketSizes().ip).toBeLessThanOrEqual(MAX_RATE_LIMIT_BUCKETS);

    // Advance past the 60s window and verify expired buckets are pruned on next insert.
    vi.advanceTimersByTime(61_000);
    expect(checkIpRateLimit("203.0.113.1")).toBe(true);
    expect(getRateLimitBucketSizes().ip).toBe(1);
  });

  it("enforces room rate limits within the window", () => {
    for (let i = 0; i < 120; i++) {
      expect(checkRoomRateLimit("room-abcdefghijklmnop")).toBe(true);
    }
    expect(checkRoomRateLimit("room-abcdefghijklmnop")).toBe(false);

    vi.advanceTimersByTime(60_000);
    expect(checkRoomRateLimit("room-abcdefghijklmnop")).toBe(true);
  });
});
