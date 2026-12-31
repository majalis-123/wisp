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

/**
 * Takes the peer messages that are on screen now. A message that has left the
 * screen again before the dwell time counts as never seen.
 */
export function updateViewedPeerMessages(
  viewedMap: Map<string, number>,
  visibleIds: string[],
  now: number,
): void {
  const visible = new Set(visibleIds);
  for (const [id, viewedAt] of viewedMap) {
    if (!visible.has(id) && now - viewedAt < VIEW_ACK_MIN_MS) viewedMap.delete(id);
  }
  for (const id of visible) recordViewedPeerMessage(viewedMap, id, now);
}

/** About one message bubble. */
const MIN_READABLE_PX = 40;

type VerticalSpan = { top: number; bottom: number };

/**
 * Whether a message is far enough inside the list to be read: all of a short
 * one, or half a list's height of one that is taller than that.
 */
export function isMessageReadable(message: VerticalSpan, list: VerticalSpan): boolean {
  const shown = Math.min(message.bottom, list.bottom) - Math.max(message.top, list.top);
  const needed = Math.min(
    message.bottom - message.top,
    Math.max(MIN_READABLE_PX, (list.bottom - list.top) / 2),
  );
  // Layout rounds to fractions of a pixel.
  return shown > 0 && shown >= needed - 1;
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
