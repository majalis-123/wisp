import type { DeviceRegistration, PendingMessage, PushSubscriptionJSON } from "./pair-types";
import { MAX_PAIR_DEVICES } from "./pair-types";
import { timingSafeEqualStr } from "./validation";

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

export async function hashDeviceToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Participant ids are visible to the peer, so knowing one proves nothing. A
 * device must present the token it registered with.
 *
 * "bind": the device paired before tokens existed. The first token it presents
 * is pinned, and from then on the id alone is no longer accepted.
 */
export function checkDeviceToken(
  device: DeviceRegistration,
  tokenHash: string | null,
): "ok" | "bind" | "denied" {
  if (device.tokenHash) {
    return tokenHash !== null && timingSafeEqualStr(device.tokenHash, tokenHash)
      ? "ok"
      : "denied";
  }
  return tokenHash === null ? "ok" : "bind";
}

export function upsertDevice(
  devices: DeviceRegistration[],
  participantId: string,
  pushSubscription: PushSubscriptionJSON | null,
  allowNew: boolean,
  tokenHash?: string,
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
        ...(tokenHash ? { tokenHash } : {}),
      },
    ],
    ok: true,
  };
}

export function isKnockAllowed(lastKnockAt: number | undefined, now: number): boolean {
  if (lastKnockAt === undefined) return true;
  return now - lastKnockAt >= KNOCK_COOLDOWN_MS;
}
