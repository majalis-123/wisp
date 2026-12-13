import { encryptEvent, decryptEvent } from "./encrypt";
import type { RoomEvent } from "@/types/protocol";

function toBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Base64Url(data: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  return toBase64Url(hash);
}

export type HandshakeResult = {
  challenge: string;
  response: string;
};

export async function createHandshakeChallenge(): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return toBase64Url(bytes.buffer);
}

export async function createHandshakeResponse(
  key: CryptoKey,
  challenge: string,
  roomLocator: string,
  sessionId: string,
): Promise<string> {
  const event: RoomEvent = {
    type: "handshake-response",
    response: await sha256Base64Url(challenge),
  };
  const encrypted = await encryptEvent(key, event, {
    roomLocator,
    sessionId,
    sequence: 0,
  });
  return encrypted.ciphertext;
}

export async function verifyHandshakeResponse(
  key: CryptoKey,
  challenge: string,
  ciphertext: string,
  iv: string,
  roomLocator: string,
  peerSessionId: string,
): Promise<boolean> {
  const expected = await sha256Base64Url(challenge);
  const event = await decryptEvent(
    key,
    { iv, ciphertext },
    { roomLocator, sessionId: peerSessionId, sequence: 0 },
    "handshake-response",
  );
  if (!event || event.type !== "handshake-response") return false;
  return event.response === expected;
}

export async function buildHandshakeEvent(challenge: string): Promise<RoomEvent> {
  return { type: "handshake", challenge };
}

export async function expectedResponse(challenge: string): Promise<string> {
  return sha256Base64Url(challenge);
}
