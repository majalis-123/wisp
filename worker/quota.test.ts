import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  MAX_MEDIA_BYTES_PER_DAY,
  endOfQuotaDay,
  fitsWithinLimits,
  mediaCharges,
  normalizeClientIp,
  roomCreationCharges,
} from "./quota";

describe("quota", () => {
  it("rejects the whole request when any single limit would be exceeded", () => {
    const used: Record<string, number> = { "room:a": 0, room: 10 };
    const charges = [
      { key: "room:a", amount: 1, limit: 5 },
      { key: "room", amount: 1, limit: 10 },
    ];
    expect(fitsWithinLimits(charges, (k) => used[k] ?? 0)).toBe(false);
    used.room = 9;
    expect(fitsWithinLimits(charges, (k) => used[k] ?? 0)).toBe(true);
  });

  it("counts an IPv6 /64 as one caller and keeps IPv4 addresses apart", () => {
    expect(normalizeClientIp("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(normalizeClientIp("2001:0DB8:0001:0002:ffff:0:0:9")).toBe("2001:db8:1:2::/64");
    expect(normalizeClientIp("2001:db8::9")).toBe("2001:db8:0:0::/64");
    expect(normalizeClientIp("::1")).toBe("0:0:0:0::/64");
    expect(normalizeClientIp("198.51.100.7")).toBe("198.51.100.7");
  });

  it("never puts the address itself into a stored key", async () => {
    const charges = [
      ...(await roomCreationCharges("198.51.100.7")),
      ...(await mediaCharges("198.51.100.7", 10)),
    ];
    expect(JSON.stringify(charges)).not.toContain("198.51");
  });

  it("keeps two overlapping days of photos below 5 GB and resets at the UTC day end", () => {
    expect(2 * MAX_MEDIA_BYTES_PER_DAY).toBeLessThan(5_000_000_000);
    expect(endOfQuotaDay(DAY_MS * 3 + 5)).toBe(DAY_MS * 4);
    expect(endOfQuotaDay(DAY_MS * 3)).toBe(DAY_MS * 4);
  });
});
