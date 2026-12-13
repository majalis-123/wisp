import type { DeviceRegistration, PendingMessage, PushSubscriptionJSON } from "./pair-types";
import { MAX_PAIR_DEVICES } from "./pair-types";

export const KNOCK_COOLDOWN_MS = 60 * 1000;

export function listPendingMessagesForParticipant(
  pendingMessages: PendingMessage[] | undefined,
): PendingMessage[] {
  return (pendingMessages ?? []).map((m) => ({
    id: m.id,
    senderParticipantId: m.senderParticipantId,
    iv: m.iv,
    ciphertext: m.ciphertext,
    createdAt: m.createdAt,
    expiresAt: m.expiresAt,
  }));
}

export function ackPendingMessagesWithMedia(
  pendingMessages: PendingMessage[] | undefined,
  participantId: string,
  messageIds: string[],
): { remaining: PendingMessage[]; deletedMediaIds: string[] } {
  const idSet = new Set(messageIds);
  const remaining: PendingMessage[] = [];
  const deletedMediaIds: string[] = [];

  for (const m of pendingMessages ?? []) {
    if (!idSet.has(m.id)) {
      remaining.push(m);
      continue;
    }
    // Only the recipient may acknowledge (delete) a message; sender's own
    // unread messages remain until the peer actually views and acks them.
    if (m.senderParticipantId === participantId) {
      remaining.push(m);
      continue;
    }
    if (m.mediaId) {
      deletedMediaIds.push(m.mediaId);
    }
  }

  return { remaining, deletedMediaIds };
}

export function ackPendingMessagesForParticipant(
  pendingMessages: PendingMessage[] | undefined,
  participantId: string,
  messageIds: string[],
): PendingMessage[] {
  return ackPendingMessagesWithMedia(pendingMessages, participantId, messageIds).remaining;
}

export function upsertDevice(
  devices: DeviceRegistration[],
  participantId: string,
  pushSubscription: PushSubscriptionJSON | null,
  allowNew: boolean,
): { devices: DeviceRegistration[]; ok: boolean } {
  const existing = devices.find((d) => d.participantId === participantId);
  if (existing) {
    const updated = devices.map((d) =>
      d.participantId === participantId
        ? {
            ...d,
            pushSubscription: pushSubscription ?? d.pushSubscription,
            registeredAt: Date.now(),
          }
        : d,
    );
    return { devices: updated, ok: true };
  }

  if (!allowNew) {
    return { devices, ok: false };
  }

  if (devices.length >= MAX_PAIR_DEVICES) {
    return { devices, ok: false };
  }

  return {
    devices: [
      ...devices,
      {
        participantId,
        pushSubscription,
        registeredAt: Date.now(),
      },
    ],
    ok: true,
  };
}

export function isKnockAllowed(lastKnockAt: number | undefined, now: number): boolean {
  if (lastKnockAt === undefined) return true;
  return now - lastKnockAt >= KNOCK_COOLDOWN_MS;
}
