import { PROTOCOL_VERSION, type ClientFrame, type ServerFrame } from "./types";

export function parseClientFrame(raw: string): ClientFrame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object") return null;
  const frame = parsed as Record<string, unknown>;

  if (frame.version !== PROTOCOL_VERSION) return null;
  if (typeof frame.type !== "string") return null;

  switch (frame.type) {
    case "join":
      if (
        typeof frame.roomLocator !== "string" ||
        typeof frame.admissionVerifier !== "string" ||
        typeof frame.participantId !== "string" ||
        (frame.deviceToken !== undefined && typeof frame.deviceToken !== "string")
      ) {
        return null;
      }
      return frame as ClientFrame;
    case "encrypted":
      if (
        typeof frame.sessionId !== "string" ||
        typeof frame.sequence !== "number" ||
        typeof frame.iv !== "string" ||
        typeof frame.ciphertext !== "string"
      ) {
        return null;
      }
      return frame as ClientFrame;
    case "leave":
      if (typeof frame.sessionId !== "string") return null;
      return frame as ClientFrame;
    case "ping":
      return frame as ClientFrame;
    default:
      return null;
  }
}

export function serializeServerFrame(frame: ServerFrame): string {
  return JSON.stringify(frame);
}
