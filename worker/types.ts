export const PROTOCOL_VERSION = 1 as const;

export const MAX_FRAME_BYTES = 64 * 1024;
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_STROKE_POINTS = 150;
export const MAX_EVENTS_PER_SECOND = 20;

export type ParticipantSlot = {
  participantId: string;
  sessionId: string;
  connected: boolean;
};

export type RoomRuntimeState = {
  protocolVersion: typeof PROTOCOL_VERSION;
  admissionVerifier: string | null;
  participants: ParticipantSlot[];
};

export type JoinFrame = {
  type: "join";
  version: typeof PROTOCOL_VERSION;
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
};

export type EncryptedPayloadFrame = {
  type: "encrypted";
  version: typeof PROTOCOL_VERSION;
  sessionId: string;
  sequence: number;
  iv: string;
  ciphertext: string;
};

export type LeaveFrame = {
  type: "leave";
  version: typeof PROTOCOL_VERSION;
  sessionId: string;
};

export type PingFrame = {
  type: "ping";
  version: typeof PROTOCOL_VERSION;
};

export type ClientFrame = JoinFrame | EncryptedPayloadFrame | LeaveFrame | PingFrame;

export type JoinAcceptedFrame = {
  type: "join_accepted";
  version: typeof PROTOCOL_VERSION;
  sessionId: string;
  role: "waiting" | "active";
  peerCount: number;
};

export type PeerJoinedFrame = {
  type: "peer_joined";
  version: typeof PROTOCOL_VERSION;
};

export type PeerLeftFrame = {
  type: "peer_left";
  version: typeof PROTOCOL_VERSION;
};

export type ErrorFrame = {
  type: "error";
  version: typeof PROTOCOL_VERSION;
  code: "admission_failed" | "room_full" | "invalid_frame" | "rate_limited";
  message: string;
};

export type PongFrame = {
  type: "pong";
  version: typeof PROTOCOL_VERSION;
};

export type ServerFrame =
  | JoinAcceptedFrame
  | PeerJoinedFrame
  | PeerLeftFrame
  | EncryptedPayloadFrame
  | ErrorFrame
  | PongFrame;

export type WebSocketAttachment = {
  expectedRoomLocator: string;
  participantId: string | null;
  sessionId: string | null;
  authenticated: boolean;
};
