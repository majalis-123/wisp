import {
  MAX_REPLY_EXCERPT_LENGTH,
  type ChatMessage,
  type ReplyReference,
  type WireReplyReference,
} from "@/types/protocol";

export const SWIPE_EDGE_GUARD_PX = 28;
export const SWIPE_LOCK_DISTANCE_PX = 10;
export const SWIPE_DIRECTION_RATIO = 1.4;
export const SWIPE_TRIGGER_PX = 52;
export const SWIPE_MAX_OFFSET_PX = 64;

export type SwipeDirectionLock = "none" | "horizontal" | "vertical";

export function sanitizeReplyExcerpt(text: string, hasPhoto: boolean): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length > 0) {
    return compact.slice(0, MAX_REPLY_EXCERPT_LENGTH);
  }
  return hasPhoto ? "写真" : "";
}

export function buildWireReplyReference(target: ChatMessage): WireReplyReference {
  const hasPhoto = Boolean(target.photo);
  return {
    messageId: target.id,
    excerpt: sanitizeReplyExcerpt(target.text, hasPhoto),
    quotedOwn: target.isOwn,
    hasPhoto,
  };
}

export function resolveReplyReference(
  wire: WireReplyReference,
  messageIsOwn: boolean,
): ReplyReference {
  return {
    messageId: wire.messageId,
    excerpt: wire.excerpt,
    authorIsOwn: messageIsOwn ? wire.quotedOwn : !wire.quotedOwn,
    hasPhoto: wire.hasPhoto,
  };
}

export function applySwipeResistance(rawDx: number): number {
  const sign = rawDx < 0 ? -1 : 1;
  const abs = Math.abs(rawDx);
  if (abs <= SWIPE_TRIGGER_PX) {
    return sign * abs * 0.85;
  }
  const extra = abs - SWIPE_TRIGGER_PX;
  const resisted = SWIPE_TRIGGER_PX * 0.85 + extra * 0.25;
  return sign * Math.min(resisted, SWIPE_MAX_OFFSET_PX);
}

export function evaluateSwipeMove(params: {
  startX: number;
  dx: number;
  dy: number;
  lock: SwipeDirectionLock;
}): {
  lock: SwipeDirectionLock;
  offsetX: number;
  triggered: boolean;
} {
  const { startX, dx, dy } = params;
  let { lock } = params;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  if (lock === "none") {
    if (absDx < SWIPE_LOCK_DISTANCE_PX && absDy < SWIPE_LOCK_DISTANCE_PX) {
      return { lock: "none", offsetX: 0, triggered: false };
    }
    // Never hijack iOS Safari left-edge back gesture on right-swipe.
    if (dx > 0 && startX < SWIPE_EDGE_GUARD_PX) {
      return { lock: "vertical", offsetX: 0, triggered: false };
    }
    if (absDx > absDy * SWIPE_DIRECTION_RATIO) {
      lock = "horizontal";
    } else {
      lock = "vertical";
    }
  }

  if (lock !== "horizontal") {
    return { lock, offsetX: 0, triggered: false };
  }

  // Still guard right-swipe if touch started in the left edge zone.
  if (dx > 0 && startX < SWIPE_EDGE_GUARD_PX) {
    return { lock: "horizontal", offsetX: 0, triggered: false };
  }

  const offsetX = applySwipeResistance(dx);
  const triggered = Math.abs(dx) >= SWIPE_TRIGGER_PX;
  return { lock: "horizontal", offsetX, triggered };
}
