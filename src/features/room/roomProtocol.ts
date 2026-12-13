import { PROTOCOL_VERSION } from "@/types/protocol";

export type ClientFrame =
  | {
      type: "join";
      version: typeof PROTOCOL_VERSION;
      roomLocator: string;
      admissionVerifier: string;
      participantId: string;
    }
  | {
      type: "encrypted";
      version: typeof PROTOCOL_VERSION;
      sessionId: string;
      sequence: number;
      iv: string;
      ciphertext: string;
    }
  | {
      type: "leave";
      version: typeof PROTOCOL_VERSION;
      sessionId: string;
    }
  | {
      type: "ping";
      version: typeof PROTOCOL_VERSION;
    };

export type ServerFrame =
  | {
      type: "join_accepted";
      version: typeof PROTOCOL_VERSION;
      sessionId: string;
      role: "waiting" | "active";
      peerCount: number;
    }
  | { type: "peer_joined"; version: typeof PROTOCOL_VERSION }
  | { type: "peer_left"; version: typeof PROTOCOL_VERSION }
  | {
      type: "encrypted";
      version: typeof PROTOCOL_VERSION;
      sessionId: string;
      sequence: number;
      iv: string;
      ciphertext: string;
    }
  | {
      type: "error";
      version: typeof PROTOCOL_VERSION;
      code: string;
      message: string;
    }
  | { type: "pong"; version: typeof PROTOCOL_VERSION };

export function parseServerFrame(raw: string): ServerFrame | null {
  try {
    const frame = JSON.parse(raw) as ServerFrame;
    if (frame.version !== PROTOCOL_VERSION) return null;
    return frame;
  } catch {
    return null;
  }
}
