import { MAX_FRAME_BYTES, MAX_STROKE_POINTS, MAX_MESSAGE_LENGTH } from "./types";
import type { PushSubscriptionJSON } from "./pair-types";

export function isValidFrameSize(raw: string): boolean {
  return new TextEncoder().encode(raw).byteLength <= MAX_FRAME_BYTES;
}

export function isValidRoomLocator(locator: string): boolean {
  return /^[A-Za-z0-9_-]{20,64}$/.test(locator);
}

export function isValidAdmissionVerifier(verifier: string): boolean {
  return /^[A-Za-z0-9_-]{20,64}$/.test(verifier);
}

export function isValidParticipantId(id: string): boolean {
  return /^[A-Za-z0-9_-]{16,64}$/.test(id);
}

/** 256-bit HMAC output, base64url without padding. */
export function isValidDeviceToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function isValidSessionId(id: string): boolean {
  return /^[A-Za-z0-9_-]{16,64}$/.test(id);
}

export function isValidMessageId(id: string): boolean {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

export function isValidMediaId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(id);
}

export function isValidEncryptedFrame(
  iv: string,
  ciphertext: string,
  sequence: number,
): boolean {
  if (!Number.isInteger(sequence) || sequence < 0 || sequence > 1_000_000) {
    return false;
  }
  return isValidCipherPair(iv, ciphertext);
}

export function isValidCipherPair(iv: string, ciphertext: string): boolean {
  if (typeof iv !== "string" || !/^[A-Za-z0-9_-]+$/.test(iv) || iv.length < 8 || iv.length > 32) {
    return false;
  }
  if (
    typeof ciphertext !== "string" ||
    !/^[A-Za-z0-9_-]+$/.test(ciphertext) ||
    ciphertext.length === 0 ||
    ciphertext.length > 60_000
  ) {
    return false;
  }
  return true;
}

/** Constant-time string comparison to avoid timing leaks on verifiers/tokens. */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);

const ALLOWED_PUSH_SUFFIXES = [
  ".push.apple.com",
  ".notify.windows.com",
  ".push.services.mozilla.com",
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > 2048) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password || parsed.port) return false;
  const host = parsed.hostname.toLowerCase();
  if (ALLOWED_PUSH_EXACT_HOSTS.has(host)) return true;
  return ALLOWED_PUSH_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

export function isValidPushSubscription(sub: unknown): sub is PushSubscriptionJSON {
  if (!sub || typeof sub !== "object") return false;
  const candidate = sub as Partial<PushSubscriptionJSON>;
  if (!candidate.endpoint || !isAllowedPushEndpoint(candidate.endpoint)) return false;
  if (!candidate.keys || typeof candidate.keys !== "object") return false;
  const { p256dh, auth } = candidate.keys;
  if (typeof p256dh !== "string" || !/^[A-Za-z0-9_-]{80,120}={0,2}$/.test(p256dh)) return false;
  if (typeof auth !== "string" || !/^[A-Za-z0-9_-]{16,48}={0,2}$/.test(auth)) return false;
  return true;
}

export type BodyReadResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 400 | 413; error: string };

/**
 * Reads a Request body chunk-by-chunk up to `maxBytes` to prevent OOM DoS
 * from oversized or chunked-transfer requests without Content-Length.
 */
export async function readBytesWithLimit(
  request: Pick<Request, "headers" | "body">,
  maxBytes: number,
): Promise<BodyReadResult<Uint8Array>> {
  const rawLen = request.headers.get("Content-Length");
  if (rawLen !== null) {
    const trimmed = rawLen.trim();
    if (!/^\d+$/.test(trimmed)) {
      return { ok: false, status: 400, error: "Invalid Content-Length" };
    }
    const len = Number(trimmed);
    if (!Number.isSafeInteger(len) || len < 0) {
      return { ok: false, status: 400, error: "Invalid Content-Length" };
    }
    if (len > maxBytes) {
      return { ok: false, status: 413, error: "Payload too large" };
    }
  }

  if (!request.body) {
    return { ok: true, data: new Uint8Array(0) };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: "Payload too large" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, data: out };
}

export async function readTextWithLimit(
  request: Pick<Request, "headers" | "body">,
  maxBytes: number,
): Promise<BodyReadResult<string>> {
  const result = await readBytesWithLimit(request, maxBytes);
  if (!result.ok) return result;
  return { ok: true, data: new TextDecoder().decode(result.data) };
}

export { MAX_STROKE_POINTS, MAX_MESSAGE_LENGTH };
