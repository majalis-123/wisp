export type PushSubscriptionJSON = {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
};

export type DeviceRegistration = {
  participantId: string;
  pushSubscription: PushSubscriptionJSON | null;
  registeredAt: number;
  /** SHA-256 of the device's secret token. Missing only on pre-token pairs. */
  tokenHash?: string;
};

export type PairingSession = {
  token: string;
  hostParticipantId: string;
  expiresAt: number;
  mode: "invite" | "replace";
  replaceParticipantId?: string;
};

export type PendingMessage = {
  id: string;
  senderParticipantId: string;
  iv: string;
  ciphertext: string;
  createdAt: number;
  expiresAt: number;
  mediaId?: string;
};

export type PairState = {
  admissionVerifier: string | null;
  devices: DeviceRegistration[];
  pairingSession: PairingSession | null;
  knockLastAt: Record<string, number>;
  pendingMessages: PendingMessage[];
  failedJoinAttempts?: number;
  joinLockedUntil?: number;
};

export type CreateSessionBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
  pushSubscription?: PushSubscriptionJSON;
};

export type JoinSessionBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
  sessionToken: string;
  pushSubscription?: PushSubscriptionJSON;
};

export type CreateReplaceBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
  target: "self" | "peer";
};

export type JoinReplaceBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
  sessionToken: string;
  pushSubscription?: PushSubscriptionJSON;
};

export type KnockBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
};

export type RegisterPushBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
  pushSubscription: PushSubscriptionJSON | null;
};

export type SendMessageBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
  id: string;
  iv: string;
  ciphertext: string;
  silent?: boolean;
  mediaId?: string;
};

export type ListMessagesBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
};

export type AckMessagesBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
  messageIds: string[];
};

export type DownloadMediaBody = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken?: string;
  mediaId: string;
};

export const PAIR_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_PAIR_DEVICES = 2;
export const MESSAGE_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_PENDING_MESSAGES = 100;
export const MAX_JSON_BODY_BYTES = 128 * 1024;
export const MAX_MEDIA_BYTES = 1_500_000;
export const MAX_STORED_MEDIA = 30;
export const MEDIA_TTL_MS = 24 * 60 * 60 * 1000;
