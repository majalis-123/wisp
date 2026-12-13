import type { PushSubscriptionJSON } from "./pair-types";
import { isAllowedPushEndpoint } from "./validation";

export type PushSendResult =
  | { ok: true; status: number }
  | { ok: false; expired: boolean; status?: number; reason: string };

export type VapidConfig = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

const encoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(input: string): Uint8Array {
  const padded = input + "=".repeat((4 - (input.length % 4)) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, data as BufferSource);
  return new Uint8Array(sig);
}

/** RFC 8292 VAPID Authorization header (`vapid t=..., k=...`) via Web Crypto ES256. */
export async function buildVapidAuthorization(
  endpoint: string,
  vapid: VapidConfig,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const audience = new URL(endpoint).origin;
  const pubBytes = base64UrlDecode(vapid.publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error("Invalid VAPID public key");
  }

  const x = base64UrlEncode(pubBytes.subarray(1, 33));
  const y = base64UrlEncode(pubBytes.subarray(33, 65));

  const signingKey = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x,
      y,
      d: vapid.privateKey,
      ext: false,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  const headerPart = base64UrlEncode(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadPart = base64UrlEncode(
    encoder.encode(
      JSON.stringify({
        aud: audience,
        exp: nowSec + 12 * 60 * 60,
        sub: vapid.subject,
      }),
    ),
  );

  const unsigned = `${headerPart}.${payloadPart}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      signingKey,
      encoder.encode(unsigned),
    ),
  );

  const jwt = `${unsigned}.${base64UrlEncode(signature)}`;
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

/** RFC 8291 + RFC 8188 `aes128gcm` Web Push payload encryption via Web Crypto. */
export async function encryptWebPushPayload(
  subscription: PushSubscriptionJSON,
  plaintext: string,
): Promise<Uint8Array> {
  const uaPublic = base64UrlDecode(subscription.keys.p256dh);
  const authSecret = base64UrlDecode(subscription.keys.auth);

  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("Invalid subscription p256dh key");
  }
  if (authSecret.length < 16) {
    throw new Error("Invalid subscription auth secret");
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;

  const asPublic = new Uint8Array(
    (await crypto.subtle.exportKey("raw", asKeyPair.publicKey)) as ArrayBuffer,
  );
  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaKey } as unknown as Parameters<typeof crypto.subtle.deriveBits>[0],
      asKeyPair.privateKey,
      256,
    ),
  );

  // RFC 8291 Section 3.3: IKM = HKDF(salt=authSecret, ikm=ecdhSecret, info="WebPush: info\0" || uaPub || asPub, L=32)
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(
    encoder.encode("WebPush: info\0"),
    uaPublic,
    asPublic,
    new Uint8Array([0x01]),
  );
  const ikm = await hmacSha256(prkKey, keyInfo);

  // RFC 8188 Section 2.2 / 2.3: CEK (16 bytes) and NONCE (12 bytes)
  const prk = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(prk, concatBytes(encoder.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([0x01])))
  ).subarray(0, 16);
  const nonce = (
    await hmacSha256(prk, concatBytes(encoder.encode("Content-Encoding: nonce\0"), new Uint8Array([0x01])))
  ).subarray(0, 12);

  const aesKey = await crypto.subtle.importKey(
    "raw",
    cek as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );

  // Delimiter 0x02 marks the final record (RFC 8188 Section 2).
  const padded = concatBytes(encoder.encode(plaintext), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      aesKey,
      padded as BufferSource,
    ),
  );

  // Header: salt(16) || rs(4, big-endian 4096) || idlen(1, 65) || asPublic(65)
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);

  return concatBytes(header, ciphertext);
}

export async function sendPushNotification(
  subscription: PushSubscriptionJSON,
  payload: { title: string; body: string; url?: string },
  vapid: VapidConfig,
): Promise<PushSendResult> {
  try {
    if (!vapid.publicKey || !vapid.privateKey || !vapid.subject) {
      return { ok: false, expired: false, reason: "Missing VAPID configuration" };
    }
    if (!isAllowedPushEndpoint(subscription.endpoint)) {
      return { ok: false, expired: true, reason: "Disallowed push endpoint" };
    }

    const [authorization, body] = await Promise.all([
      buildVapidAuthorization(subscription.endpoint, vapid),
      encryptWebPushPayload(subscription, JSON.stringify(payload)),
    ]);

    // Use redirect: "manual" (not "error") because Cloudflare Workers with
    // compatibility_date < 2026-12-22 throws TypeError on redirect: "error"
    // before sending any request. Non-2xx (including 3xx) is rejected below
    // without following the redirect target.
    const res = await fetch(subscription.endpoint, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: authorization,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "high",
      },
      body: body as BodyInit,
    });

    if (res.status >= 200 && res.status < 300) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: true, status: res.status };
    }

    const expired = res.status === 404 || res.status === 410;
    await res.body?.cancel().catch(() => undefined);
    return {
      ok: false,
      expired,
      status: res.status,
      reason: `Push service HTTP ${res.status}`,
    };
  } catch {
    return {
      ok: false,
      expired: false,
      reason: "Push request failed",
    };
  }
}
