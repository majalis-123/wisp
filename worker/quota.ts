/**
 * Exact, account-wide daily counters.
 *
 * The per-isolate buckets in rate-limit.ts reset whenever a request lands on
 * another isolate, so they cannot bound how much an anonymous caller stores in
 * total. These counters live in one reserved PairObject instance instead and are
 * only consulted when a new room is created or a photo is stored.
 */

/** ":" is not allowed in a room locator, so this can never collide with a room. */
export const QUOTA_OBJECT_NAME = "quota:global";

export const DAY_MS = 24 * 60 * 60 * 1000;

export const MAX_ROOMS_PER_IP_PER_DAY = 20;
export const MAX_ROOMS_PER_DAY = 200;
export const MAX_MEDIA_BYTES_PER_IP_PER_DAY = 300_000_000;
// Media lives for 24h, so at most two daily windows overlap: 2 x 2 GB stays
// below the 5 GB that a free Cloudflare account may store in total.
export const MAX_MEDIA_BYTES_PER_DAY = 2_000_000_000;

export type QuotaCharge = {
  key: string;
  amount: number;
  limit: number;
};

/** All-or-nothing: a request that breaks one limit must not consume the others. */
export function fitsWithinLimits(
  charges: QuotaCharge[],
  usedAmount: (key: string) => number,
): boolean {
  return charges.every((c) => usedAmount(c.key) + c.amount <= c.limit);
}

export function endOfQuotaDay(now: number): number {
  return (Math.floor(now / DAY_MS) + 1) * DAY_MS;
}

/** One IPv6 customer owns a whole /64, so count that prefix as a single caller. */
export function normalizeClientIp(ip: string): string {
  const raw = ip.trim().toLowerCase();
  if (!raw.includes(":")) return raw || "unknown";
  const [head, tail] = raw.split("::", 2);
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const missing = Math.max(0, 8 - headGroups.length - tailGroups.length);
  const groups =
    tail === undefined
      ? headGroups
      : [...headGroups, ...Array<string>(missing).fill("0"), ...tailGroups];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

/** Only a digest is stored, and it is deleted at the end of the UTC day. */
async function clientKey(ip: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`wisp-quota:${normalizeClientIp(ip)}`),
  );
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function roomCreationCharges(ip: string): Promise<QuotaCharge[]> {
  return [
    { key: `room:${await clientKey(ip)}`, amount: 1, limit: MAX_ROOMS_PER_IP_PER_DAY },
    { key: "room", amount: 1, limit: MAX_ROOMS_PER_DAY },
  ];
}

export async function mediaCharges(ip: string, bytes: number): Promise<QuotaCharge[]> {
  return [
    {
      key: `media:${await clientKey(ip)}`,
      amount: bytes,
      limit: MAX_MEDIA_BYTES_PER_IP_PER_DAY,
    },
    { key: "media", amount: bytes, limit: MAX_MEDIA_BYTES_PER_DAY },
  ];
}
