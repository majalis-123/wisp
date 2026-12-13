type Bucket = {
  count: number;
  resetAt: number;
};

const ipBuckets = new Map<string, Bucket>();
const roomBuckets = new Map<string, Bucket>();

// Host polls session-status every few seconds while waiting for a peer.
const IP_LIMIT = 120;
const IP_WINDOW_MS = 60_000;
const ROOM_LIMIT = 120;
const ROOM_WINDOW_MS = 60_000;
export const MAX_RATE_LIMIT_BUCKETS = 5_000;

function pruneBuckets(buckets: Map<string, Bucket>, now: number): void {
  for (const [k, b] of buckets) {
    if (now >= b.resetAt) {
      buckets.delete(k);
    }
  }
  while (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }
}

function checkBucket(
  buckets: Map<string, Bucket>,
  key: string,
  limit: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);

  if (!bucket || now >= bucket.resetAt) {
    if (bucket) {
      buckets.delete(key);
    } else if (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
      pruneBuckets(buckets, now);
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }

  if (bucket.count >= limit) {
    return false;
  }

  bucket.count += 1;
  return true;
}

export function checkIpRateLimit(ip: string): boolean {
  return checkBucket(ipBuckets, ip, IP_LIMIT, IP_WINDOW_MS);
}

export function checkRoomRateLimit(roomLocator: string): boolean {
  return checkBucket(roomBuckets, roomLocator, ROOM_LIMIT, ROOM_WINDOW_MS);
}

export function clearRateLimitBuckets(): void {
  ipBuckets.clear();
  roomBuckets.clear();
}

export function getRateLimitBucketSizes(): { ip: number; room: number } {
  return { ip: ipBuckets.size, room: roomBuckets.size };
}
