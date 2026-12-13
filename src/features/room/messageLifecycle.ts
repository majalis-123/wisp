import { MAX_MESSAGES, type ChatMessage, type ConnectionState } from "@/types/protocol";

export const VIEW_ACK_MIN_MS = 1500;

export type ViewGuardState = {
  unlocked: boolean;
  visibilityState: DocumentVisibilityState | "visible" | "hidden";
  chatVisible: boolean;
};

export function canViewMessages(state: ViewGuardState): boolean {
  return state.unlocked && state.visibilityState === "visible" && state.chatVisible;
}

export function recordViewedPeerMessage(
  viewedMap: Map<string, number>,
  messageId: string,
  now: number,
): void {
  if (!viewedMap.has(messageId)) {
    viewedMap.set(messageId, now);
  }
}

export function collectAckableMessageIds(
  viewedMap: Map<string, number>,
  now: number,
  options?: { force?: boolean; minViewMs?: number },
): string[] {
  const force = options?.force ?? false;
  const minViewMs = options?.minViewMs ?? VIEW_ACK_MIN_MS;
  const ids: string[] = [];

  for (const [id, viewedAt] of viewedMap.entries()) {
    if (force || now - viewedAt >= minViewMs) {
      ids.push(id);
    }
  }

  return ids;
}

export function mergeMessages(
  existing: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] {
  if (incoming.length === 0) return existing;

  const byId = new Map<string, ChatMessage>();
  for (const msg of existing) {
    byId.set(msg.id, msg);
  }

  let changed = false;
  for (const msg of incoming) {
    if (!byId.has(msg.id)) {
      byId.set(msg.id, msg);
      changed = true;
    }
  }

  if (!changed) return existing;

  return Array.from(byId.values())
    .sort((a, b) => a.sentAt - b.sentAt)
    .slice(-MAX_MESSAGES);
}

export type RoomCapabilities = {
  inRoom: boolean;
  isOnline: boolean;
  statusLabel: string;
  canChat: boolean;
  canKnock: boolean;
  canvasDisabled: boolean;
};

export function getRoomCapabilities(
  connectionState: ConnectionState,
  knockBusy: boolean,
): RoomCapabilities {
  const inRoom = connectionState !== "idle" && connectionState !== "closed";
  const isOnline = connectionState === "connected";
  const statusLabel = isOnline
    ? "オンライン"
    : connectionState === "connecting" || connectionState === "verifying"
      ? "接続中..."
      : "オフライン";

  return {
    inRoom,
    isOnline,
    statusLabel,
    // Async HTTP messaging works whenever the user has an active room session,
    // even while the peer is offline or the WebSocket is connecting / verifying.
    canChat: inRoom,
    canKnock: !knockBusy && inRoom,
    canvasDisabled: !isOnline,
  };
}
