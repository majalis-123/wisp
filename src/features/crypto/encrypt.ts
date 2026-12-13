import { PROTOCOL_VERSION, type RoomEvent } from "@/types/protocol";

export type EncryptContext = {
  roomLocator: string;
  sessionId: string;
  sequence: number;
};

function buildAad(ctx: EncryptContext, eventType: string): Uint8Array {
  const encoder = new TextEncoder();
  return encoder.encode(
    `${PROTOCOL_VERSION}|${ctx.roomLocator}|${eventType}|${ctx.sessionId}|${ctx.sequence}`,
  );
}

function toBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export type EncryptedPayload = {
  iv: string;
  ciphertext: string;
};

export async function encryptEvent(
  key: CryptoKey,
  event: RoomEvent,
  ctx: EncryptContext,
): Promise<EncryptedPayload> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(event));
  const aad = buildAad(ctx, event.type);

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
    key,
    plaintext,
  );

  return {
    iv: toBase64Url(iv.buffer),
    ciphertext: toBase64Url(ciphertext),
  };
}

export async function decryptEvent(
  key: CryptoKey,
  payload: EncryptedPayload,
  ctx: EncryptContext,
  expectedType: string,
): Promise<RoomEvent | null> {
  try {
    const iv = fromBase64Url(payload.iv);
    const ciphertext = fromBase64Url(payload.ciphertext);
    const aad = buildAad(ctx, expectedType);

    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
      key,
      ciphertext as BufferSource,
    );

    const event = JSON.parse(new TextDecoder().decode(plaintext)) as RoomEvent;
    if (event.type !== expectedType) return null;
    return event;
  } catch {
    return null;
  }
}

export async function decryptEventAnyType(
  key: CryptoKey,
  payload: EncryptedPayload,
  ctx: EncryptContext,
  eventType: string,
): Promise<RoomEvent | null> {
  return decryptEvent(key, payload, ctx, eventType);
}
