import {
  KEY_DERIVATION_ITERATIONS,
  KEY_SALT,
  type DerivedKeys,
} from "@/types/protocol";
import { normalizeSecret } from "./normalizeSecret";

function toBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(data: Uint8Array): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", data as BufferSource);
}

async function hmacSha256(key: CryptoKey, data: Uint8Array): Promise<ArrayBuffer> {
  return crypto.subtle.sign("HMAC", key, data as BufferSource);
}

async function hkdfExpand(
  prk: ArrayBuffer,
  info: string,
  length: number,
): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey(
    "raw",
    prk,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const infoBytes = new TextEncoder().encode(info);
  const output = new Uint8Array(length);
  let offset = 0;
  let counter = 1;
  let prev = new Uint8Array(0);

  while (offset < length) {
    const input = new Uint8Array(prev.length + infoBytes.length + 1);
    input.set(prev, 0);
    input.set(infoBytes, prev.length);
    input[prev.length + infoBytes.length] = counter;
    const block = new Uint8Array(await crypto.subtle.sign("HMAC", key, input));
    const toCopy = Math.min(block.length, length - offset);
    output.set(block.subarray(0, toCopy), offset);
    prev = block;
    offset += toCopy;
    counter += 1;
  }

  return output.buffer;
}

async function deriveSubKey(
  masterKey: ArrayBuffer,
  info: string,
): Promise<ArrayBuffer> {
  return hkdfExpand(masterKey, info, 32);
}

export async function deriveKeys(secret: string): Promise<DerivedKeys> {
  const normalized = normalizeSecret(secret);
  const encoder = new TextEncoder();

  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(normalized),
    "PBKDF2",
    false,
    ["deriveBits"],
  );

  const masterBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(KEY_SALT),
      iterations: KEY_DERIVATION_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    256,
  );

  const roomLocatorKey = await deriveSubKey(masterBits, "room-locator");
  const admissionKey = await deriveSubKey(masterBits, "admission");
  const contentKeyBytes = await deriveSubKey(masterBits, "content-encryption");

  const locatorInput = new Uint8Array([
    ...encoder.encode("room-locator"),
    ...new Uint8Array(roomLocatorKey),
  ]);
  const roomLocator = toBase64Url(await sha256(locatorInput));

  const admissionHmacKey = await crypto.subtle.importKey(
    "raw",
    admissionKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const admissionVerifier = toBase64Url(
    await hmacSha256(admissionHmacKey, encoder.encode(roomLocator)),
  );

  const contentEncryptionKey = await crypto.subtle.importKey(
    "raw",
    contentKeyBytes,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );

  return { roomLocator, admissionVerifier, contentEncryptionKey };
}
