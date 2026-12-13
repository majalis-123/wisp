import { describe, it, expect } from "vitest";
import {
  SWIPE_EDGE_GUARD_PX,
  SWIPE_MAX_OFFSET_PX,
  SWIPE_TRIGGER_PX,
  buildWireReplyReference,
  evaluateSwipeMove,
  resolveReplyReference,
  sanitizeReplyExcerpt,
} from "./replyHelpers";
import type { ChatMessage } from "@/types/protocol";

describe("replyHelpers", () => {
  it("sanitizes excerpts, truncates to 80 chars, and falls back to 写真 for photo-only messages", () => {
    expect(sanitizeReplyExcerpt("  hello\n\tworld  ", false)).toBe("hello world");
    expect(sanitizeReplyExcerpt("あ".repeat(100), false)).toHaveLength(80);
    expect(sanitizeReplyExcerpt("", true)).toBe("写真");
    expect(sanitizeReplyExcerpt("   ", true)).toBe("写真");
    expect(sanitizeReplyExcerpt("夕焼け", true)).toBe("夕焼け");
  });

  it("resolves authorIsOwn from the local viewer perspective", () => {
    const ownTarget: ChatMessage = {
      id: "m1",
      text: "自分の発言",
      isOwn: true,
      sentAt: 1000,
    };
    const wire = buildWireReplyReference(ownTarget);
    expect(wire).toEqual({
      messageId: "m1",
      excerpt: "自分の発言",
      quotedOwn: true,
      hasPhoto: false,
    });

    // When displayed on the sender's own screen (or restored from async list), authorIsOwn stays true.
    expect(resolveReplyReference(wire, true).authorIsOwn).toBe(true);
    // When received by the peer, the sender's own quoted message belongs to the peer ("相手"), so authorIsOwn is false.
    expect(resolveReplyReference(wire, false).authorIsOwn).toBe(false);

    // Replying to peer's message (quotedOwn = false): on peer's screen, that quote refers to peer's own message (authorIsOwn = true).
    const peerTarget: ChatMessage = {
      id: "m2",
      text: "",
      isOwn: false,
      sentAt: 2000,
      photo: {
        id: "photo-1",
        mime: "image/jpeg",
        width: 800,
        height: 600,
        size: 12000,
        status: "ready",
      },
    };
    const wireReplyToPeer = buildWireReplyReference(peerTarget);
    expect(wireReplyToPeer.excerpt).toBe("写真");
    expect(wireReplyToPeer.hasPhoto).toBe(true);
    expect(resolveReplyReference(wireReplyToPeer, true).authorIsOwn).toBe(false);
    expect(resolveReplyReference(wireReplyToPeer, false).authorIsOwn).toBe(true);
  });

  it("guards iOS left-edge right-swipe and supports bidirectional swipe-to-reply", () => {
    // Near left edge (< 28px): right-swipe must be ignored so Safari back gesture works.
    const edgeRight = evaluateSwipeMove({
      startX: SWIPE_EDGE_GUARD_PX - 5,
      dx: 30,
      dy: 2,
      lock: "none",
    });
    expect(edgeRight.lock).toBe("vertical");
    expect(edgeRight.offsetX).toBe(0);
    expect(edgeRight.triggered).toBe(false);

    // Vertical scroll locks to vertical and cancels horizontal swipe.
    const vertical = evaluateSwipeMove({
      startX: 120,
      dx: 8,
      dy: 20,
      lock: "none",
    });
    expect(vertical.lock).toBe("vertical");
    expect(vertical.offsetX).toBe(0);

    // Normal right-swipe past threshold triggers reply and clamps offset.
    const rightTrigger = evaluateSwipeMove({
      startX: 100,
      dx: SWIPE_TRIGGER_PX + 100,
      dy: 4,
      lock: "none",
    });
    expect(rightTrigger.lock).toBe("horizontal");
    expect(rightTrigger.triggered).toBe(true);
    expect(rightTrigger.offsetX).toBe(SWIPE_MAX_OFFSET_PX);

    // Left-swipe (great for right-aligned own bubbles with one thumb) also triggers cleanly.
    const leftTrigger = evaluateSwipeMove({
      startX: 300,
      dx: -SWIPE_TRIGGER_PX,
      dy: 3,
      lock: "none",
    });
    expect(leftTrigger.lock).toBe("horizontal");
    expect(leftTrigger.triggered).toBe(true);
    expect(leftTrigger.offsetX).toBeLessThan(0);
  });
});
