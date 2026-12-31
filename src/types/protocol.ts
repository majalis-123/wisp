export const PROTOCOL_VERSION = 1 as const;
export const KEY_DERIVATION_ITERATIONS = 310_000;
export const KEY_NAMESPACE = "secret-room-v1";
export const KEY_SALT = "secret-room-pbkdf2-v1";

export const MIN_SECRET_LENGTH = 8;
export const MAX_SECRET_LENGTH = 100;
export const RECOMMENDED_SECRET_LENGTH = 12;

export const MIN_POINT_DISTANCE = 0.003;
export const MAX_STROKE_POINTS = 150;
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_REPLY_EXCERPT_LENGTH = 80;
export const MAX_WIRE_REPLY_EXCERPT_LENGTH = 120;
export const MAX_LINK_PREVIEW_URL_LENGTH = 2048;
export const MAX_LINK_PREVIEW_TITLE_LENGTH = 160;
export const MAX_LINK_PREVIEW_DESC_LENGTH = 240;
export const MAX_LINK_PREVIEW_SITE_LENGTH = 80;
export const MAX_LINK_PREVIEW_IMAGE_DATA_URL_LENGTH = 36_000;
export const MAX_MESSAGES = 100;
export const MAX_STROKES = 500;
export const STROKE_PREVIEW_INTERVAL_MS = 60;
export const PEN_WIDTHS = [2, 4, 6] as const;

export type WireReplyReference = {
  messageId: string;
  excerpt: string;
  quotedOwn: boolean;
  hasPhoto?: boolean;
};

export type ReplyReference = {
  messageId: string;
  excerpt: string;
  authorIsOwn: boolean;
  hasPhoto?: boolean;
};

export type WirePhotoMeta = {
  id: string;
  key: string;
  iv: string;
  mime: string;
  width: number;
  height: number;
  size: number;
};

export type ChatPhoto = {
  id: string;
  mime: string;
  width: number;
  height: number;
  size: number;
  status: "loading" | "ready" | "expired" | "error";
  objectUrl?: string;
};

export type WireLinkPreview = {
  url: string;
  title: string;
  description?: string;
  siteName?: string;
  imageDataUrl?: string;
};

export type Point = {
  x: number;
  y: number;
};

export type AllowedColor = "#e8e8e8" | "#f4845f" | "#6aab8a" | "#7b9fd4" | "#c97b9a";

export const ALLOWED_COLORS: AllowedColor[] = [
  "#e8e8e8",
  "#f4845f",
  "#6aab8a",
  "#7b9fd4",
  "#c97b9a",
];

export type Stroke = {
  id: string;
  senderSessionId: string;
  color: AllowedColor;
  width: number;
  points: Point[];
};

export type WatchPlayback = {
  videoId: string;
  playing: boolean;
  currentTime: number;
  updatedAt: number;
};

export type CanvasPhoto = {
  id: string;
  mime: string;
  width: number;
  height: number;
  size: number;
  status: "loading" | "ready" | "expired" | "error";
  objectUrl?: string;
};

export type RoomEvent =
  | { type: "handshake"; challenge: string }
  | { type: "handshake-response"; response: string }
  | {
      type: "message";
      id: string;
      text: string;
      x: number;
      y: number;
      replyTo?: WireReplyReference;
      photo?: WirePhotoMeta;
      linkPreview?: WireLinkPreview;
    }
  | { type: "stroke-preview"; stroke: Stroke }
  | { type: "stroke"; stroke: Stroke }
  | { type: "undo"; strokeId: string }
  | { type: "canvas-photo"; photo: WirePhotoMeta; revision: number }
  | { type: "canvas-photo-clear"; revision: number }
  | { type: "canvas-sync-request" }
  | { type: "canvas-sync"; photo: WirePhotoMeta | null; revision: number }
  | { type: "watch-open"; videoId: string; epoch: number }
  | {
      type: "watch-control";
      videoId: string;
      playing: boolean;
      currentTime: number;
      updatedAt: number;
    }
  | { type: "watch-close"; epoch: number }
  | { type: "watch-sync-request" }
  | {
      type: "watch-sync";
      videoId: string | null;
      playing: boolean;
      currentTime: number;
      updatedAt: number;
      closed: boolean;
      epoch: number;
    };

export const ROOM_EVENT_TYPES = [
  "message",
  "stroke-preview",
  "stroke",
  "undo",
  "canvas-photo",
  "canvas-photo-clear",
  "canvas-sync-request",
  "canvas-sync",
  "watch-open",
  "watch-control",
  "watch-close",
  "watch-sync-request",
  "watch-sync",
] as const;

export type DerivedKeys = {
  roomLocator: string;
  admissionVerifier: string;
  contentEncryptionKey: CryptoKey;
};

export type ChatMessage = {
  id: string;
  text: string;
  isOwn: boolean;
  sentAt: number;
  replyTo?: ReplyReference;
  photo?: ChatPhoto;
  linkPreview?: WireLinkPreview;
};

export type ConnectionState =
  | "idle"
  | "connecting"
  | "waiting"
  | "verifying"
  | "connected"
  | "peer-disconnected"
  | "reconnecting"
  | "closed";

export const APP_NAME = "wisp";
export const APP_TAGLINE = "いまだけ話せて、ふわっと消える";

export type SessionCredentials = {
  roomLocator: string;
  admissionVerifier: string;
  contentEncryptionKey: CryptoKey;
  participantId: string;
  deviceToken: string;
};
