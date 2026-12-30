import {
  PROTOCOL_VERSION,
  type WireLinkPreview,
  type WirePhotoMeta,
  type WireReplyReference,
} from "@/types/protocol";
import {
  isValidReceivedMessage,
  isValidWireLinkPreview,
  isValidWirePhotoMeta,
  isValidWireReplyReference,
} from "@/lib/validation";

export type AsyncMessagePayload = {
  type: "message";
  text: string;
  replyTo?: WireReplyReference;
  photo?: WirePhotoMeta;
  linkPreview?: WireLinkPreview;
};

export type EncryptAsyncMessageInput = {
  text: string;
  replyTo?: WireReplyReference;
  photo?: WirePhotoMeta;
  linkPreview?: WireLinkPreview;
};

function toBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function buildAad(roomLocator: string, messageId: string, senderParticipantId: string): Uint8Array {
  return new TextEncoder().encode(
    `${PROTOCOL_VERSION}|async|${roomLocator}|${messageId}|${senderParticipantId}`,
  );
}

export async function encryptAsyncMessagePayload(
  key: CryptoKey,
  payload: EncryptAsyncMessageInput,
  roomLocator: string,
  messageId: string,
  senderParticipantId: string,
): Promise<{ iv: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wire: AsyncMessagePayload = {
    type: "message",
    text: payload.text,
    ...(payload.replyTo ? { replyTo: payload.replyTo } : {}),
    ...(payload.photo ? { photo: payload.photo } : {}),
    ...(payload.linkPreview ? { linkPreview: payload.linkPreview } : {}),
  };
  const plaintext = new TextEncoder().encode(JSON.stringify(wire));
  const aad = buildAad(roomLocator, messageId, senderParticipantId);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
    key,
    plaintext,
  );
  return { iv: toBase64Url(iv.buffer), ciphertext: toBase64Url(ciphertext) };
}

export async function decryptAsyncMessagePayload(
  key: CryptoKey,
  payload: { iv: string; ciphertext: string },
  roomLocator: string,
  messageId: string,
  senderParticipantId: string,
): Promise<AsyncMessagePayload | null> {
  try {
    const iv = fromBase64Url(payload.iv);
    const ciphertext = fromBase64Url(payload.ciphertext);
    const aad = buildAad(roomLocator, messageId, senderParticipantId);
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv as BufferSource,
        additionalData: aad as BufferSource,
        tagLength: 128,
      },
      key,
      ciphertext as BufferSource,
    );
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as Record<string, unknown>;
    if (parsed.type !== "message" || typeof parsed.text !== "string") return null;

    let replyTo: WireReplyReference | undefined;
    if (parsed.replyTo !== undefined) {
      if (!isValidWireReplyReference(parsed.replyTo)) return null;
      replyTo = parsed.replyTo;
    }

    let photo: WirePhotoMeta | undefined;
    if (parsed.photo !== undefined) {
      if (!isValidWirePhotoMeta(parsed.photo)) return null;
      photo = parsed.photo;
    }

    let linkPreview: WireLinkPreview | undefined;
    if (parsed.linkPreview !== undefined) {
      if (!isValidWireLinkPreview(parsed.linkPreview)) return null;
      linkPreview = parsed.linkPreview;
    }

    if (!isValidReceivedMessage(parsed.text, Boolean(photo))) return null;

    return {
      type: "message",
      text: parsed.text,
      ...(replyTo ? { replyTo } : {}),
      ...(photo ? { photo } : {}),
      ...(linkPreview ? { linkPreview } : {}),
    };
  } catch {
    return null;
  }
}

export async function encryptAsyncText(
  key: CryptoKey,
  text: string,
  roomLocator: string,
  messageId: string,
  senderParticipantId: string,
): Promise<{ iv: string; ciphertext: string }> {
  return encryptAsyncMessagePayload(key, { text }, roomLocator, messageId, senderParticipantId);
}

export async function decryptAsyncText(
  key: CryptoKey,
  payload: { iv: string; ciphertext: string },
  roomLocator: string,
  messageId: string,
  senderParticipantId: string,
): Promise<string | null> {
  const decoded = await decryptAsyncMessagePayload(
    key,
    payload,
    roomLocator,
    messageId,
    senderParticipantId,
  );
  return decoded ? decoded.text : null;
}
