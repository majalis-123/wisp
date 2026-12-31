const DEVICE_SECRET_KEY = "secret-room-device-secret";

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function getOrCreateDeviceSecret(): string {
  const existing = localStorage.getItem(DEVICE_SECRET_KEY);
  if (existing && /^[A-Za-z0-9_-]{43}$/.test(existing)) return existing;
  const secret = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  localStorage.setItem(DEVICE_SECRET_KEY, secret);
  return secret;
}

/**
 * Proof that a request comes from this device and not from someone who merely
 * learned its participant id. Derived rather than issued by the server, so a
 * lost response can never leave the two sides with different tokens.
 */
export async function deriveDeviceToken(
  roomLocator: string,
  participantId: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(getOrCreateDeviceSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`wisp-device-token:v1:${roomLocator}:${participantId}`),
  );
  return toBase64Url(new Uint8Array(mac));
}
