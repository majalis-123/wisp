import type { PushSubscriptionJSON } from "@/features/push/pushClient";
import { MAX_MEDIA_CIPHERTEXT_BYTES } from "@/features/media/photoCrypto";

export type PairCredentials = {
  roomLocator: string;
  admissionVerifier: string;
  participantId: string;
  deviceToken: string;
};

export type PendingEncryptedMessage = {
  id: string;
  senderParticipantId: string;
  iv: string;
  ciphertext: string;
  createdAt: number;
  expiresAt: number;
};

async function postPair<T>(
  path: string,
  body: Record<string, unknown>,
  options?: { keepalive?: boolean },
): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    keepalive: options?.keepalive,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? "Request failed");
  }
  return data;
}

export async function createPairingSession(
  creds: PairCredentials,
  pushSubscription?: PushSubscriptionJSON | null,
): Promise<{ sessionToken: string; complete: boolean }> {
  return postPair("/api/pair/create-session", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
    pushSubscription: pushSubscription ?? undefined,
  });
}

export async function joinPairingSession(
  creds: PairCredentials,
  sessionToken: string,
  pushSubscription?: PushSubscriptionJSON | null,
): Promise<{ complete: boolean }> {
  return postPair("/api/pair/join-session", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
    sessionToken,
    pushSubscription: pushSubscription ?? undefined,
  });
}

export async function createReplaceSession(
  creds: PairCredentials,
  target: "self" | "peer",
): Promise<{ sessionToken: string; replaceParticipantId: string }> {
  return postPair("/api/pair/create-replace-session", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
    target,
  });
}

export async function joinReplaceSession(
  creds: PairCredentials,
  sessionToken: string,
  pushSubscription?: PushSubscriptionJSON | null,
): Promise<{ complete: boolean }> {
  return postPair("/api/pair/join-replace", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
    sessionToken,
    pushSubscription: pushSubscription ?? undefined,
  });
}

export async function getPairingStatus(
  creds: PairCredentials,
): Promise<{ complete: boolean; deviceCount: number; sessionMode?: string | null }> {
  return postPair("/api/pair/session-status", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
  });
}

export async function registerPushSubscription(
  creds: PairCredentials,
  pushSubscription: PushSubscriptionJSON | null,
): Promise<{ ok: boolean; registered?: boolean }> {
  return postPair("/api/pair/register-push", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
    pushSubscription,
  });
}

export type PushStatusResult = {
  selfRegistered: boolean;
  peerJoined: boolean;
  peerRegistered: boolean;
};

export async function getPushStatus(creds: PairCredentials): Promise<PushStatusResult> {
  return postPair("/api/pair/push-status", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
  });
}

export async function sendTestPush(
  creds: PairCredentials,
): Promise<{ ok: boolean; reason?: string; detail?: string }> {
  return postPair("/api/pair/push-test", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
  });
}

export type KnockResult = {
  sent: number;
  reason?: "no_peer" | "peer_unsubscribed" | "send_failed";
  detail?: string;
};

export async function knockPeer(creds: PairCredentials): Promise<KnockResult> {
  return postPair("/api/push/knock", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
  });
}

export async function sendEncryptedMessage(
  creds: PairCredentials,
  message: {
    id: string;
    iv: string;
    ciphertext: string;
    silent?: boolean;
    mediaId?: string;
  },
): Promise<{ pushSent: number }> {
  return postPair("/api/pair/messages/send", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
    id: message.id,
    iv: message.iv,
    ciphertext: message.ciphertext,
    silent: message.silent ?? false,
    ...(message.mediaId ? { mediaId: message.mediaId } : {}),
  });
}

export type UploadMediaResult =
  | { ok: true; mediaId: string; size: number }
  | { ok: false; error: string; status?: number };

export async function uploadEncryptedMedia(
  creds: PairCredentials,
  ciphertext: ArrayBuffer,
): Promise<UploadMediaResult> {
  try {
    const res = await fetch("/api/pair/media/upload", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Room-Locator": creds.roomLocator,
        "X-Participant-Id": creds.participantId,
        "X-Admission-Verifier": creds.admissionVerifier,
        "X-Device-Token": creds.deviceToken,
      },
      body: ciphertext,
    });
    const data = (await res.json().catch(() => ({}))) as {
      mediaId?: string;
      size?: number;
      error?: string;
    };
    if (!res.ok || !data.mediaId) {
      return {
        ok: false,
        error: data.error ?? "Upload failed",
        status: res.status,
      };
    }
    return {
      ok: true,
      mediaId: data.mediaId,
      size: typeof data.size === "number" ? data.size : ciphertext.byteLength,
    };
  } catch {
    return { ok: false, error: "Network error" };
  }
}

export type DownloadMediaResult =
  | { ok: true; data: ArrayBuffer }
  | { ok: false; notFound?: boolean; error?: string };

export async function downloadEncryptedMedia(
  creds: PairCredentials,
  mediaId: string,
): Promise<DownloadMediaResult> {
  try {
    const res = await fetch("/api/pair/media/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomLocator: creds.roomLocator,
        admissionVerifier: creds.admissionVerifier,
        participantId: creds.participantId,
        deviceToken: creds.deviceToken,
        mediaId,
      }),
    });
    if (res.status === 404) {
      return { ok: false, notFound: true };
    }
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const contentLengthHeader = res.headers.get("Content-Length");
    if (contentLengthHeader !== null) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > MAX_MEDIA_CIPHERTEXT_BYTES) {
        return { ok: false, error: "Media too large" };
      }
    }
    const data = await res.arrayBuffer();
    if (data.byteLength > MAX_MEDIA_CIPHERTEXT_BYTES) {
      return { ok: false, error: "Media too large" };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: "Network error" };
  }
}

export async function deleteEncryptedMedia(
  creds: PairCredentials,
  mediaId: string,
): Promise<void> {
  try {
    await fetch("/api/pair/media/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomLocator: creds.roomLocator,
        admissionVerifier: creds.admissionVerifier,
        participantId: creds.participantId,
        deviceToken: creds.deviceToken,
        mediaId,
      }),
    });
  } catch {
    /* ignore: TTL still expires the blob */
  }
}

export async function listEncryptedMessages(
  creds: PairCredentials,
): Promise<{ messages: PendingEncryptedMessage[] }> {
  return postPair("/api/pair/messages/list", {
    roomLocator: creds.roomLocator,
    admissionVerifier: creds.admissionVerifier,
    participantId: creds.participantId,
    deviceToken: creds.deviceToken,
  });
}

export async function ackEncryptedMessages(
  creds: PairCredentials,
  messageIds: string[],
  options?: { keepalive?: boolean },
): Promise<void> {
  await postPair(
    "/api/pair/messages/ack",
    {
      roomLocator: creds.roomLocator,
      admissionVerifier: creds.admissionVerifier,
      participantId: creds.participantId,
      deviceToken: creds.deviceToken,
      messageIds,
    },
    { keepalive: options?.keepalive ?? true },
  );
}
