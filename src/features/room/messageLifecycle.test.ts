import { describe, it, expect } from "vitest";
import {
  VIEW_ACK_MIN_MS,
  canViewMessages,
  collectAckableMessageIds,
  getRoomCapabilities,
  mergeMessages,
  recordViewedPeerMessage,
} from "./messageLifecycle";
import type { ChatMessage, ConnectionState } from "@/types/protocol";

describe("messageLifecycle", () => {
  it("requires unlocked + visible + chatVisible to view messages", () => {
    expect(
      canViewMessages({ unlocked: true, visibilityState: "visible", chatVisible: true }),
    ).toBe(true);
    expect(
      canViewMessages({ unlocked: false, visibilityState: "visible", chatVisible: true }),
    ).toBe(false);
    expect(
      canViewMessages({ unlocked: true, visibilityState: "hidden", chatVisible: true }),
    ).toBe(false);
    expect(
      canViewMessages({ unlocked: true, visibilityState: "visible", chatVisible: false }),
    ).toBe(false);
  });

  it("does not ack messages viewed for less than dwell time unless forced", () => {
    const viewed = new Map<string, number>();
    recordViewedPeerMessage(viewed, "m1", 10_000);
    recordViewedPeerMessage(viewed, "m2", 11_000);
    // Repeated record keeps earliest viewed timestamp.
    recordViewedPeerMessage(viewed, "m1", 12_000);

    expect(collectAckableMessageIds(viewed, 10_000 + VIEW_ACK_MIN_MS - 1)).toEqual([]);
    expect(collectAckableMessageIds(viewed, 10_000 + VIEW_ACK_MIN_MS)).toEqual(["m1"]);
    expect(collectAckableMessageIds(viewed, 11_000 + VIEW_ACK_MIN_MS)).toEqual(["m1", "m2"]);
    // Forced ack (e.g. user sent a reply or explicitly left room) acks all displayed peer messages.
    expect(collectAckableMessageIds(viewed, 11_050, { force: true })).toEqual(["m1", "m2"]);
  });

  it("merges messages chronologically without duplicates", () => {
    const existing: ChatMessage[] = [
      { id: "m2", text: "second", isOwn: false, sentAt: 200 },
    ];
    const incoming: ChatMessage[] = [
      { id: "m1", text: "first", isOwn: true, sentAt: 100 },
      { id: "m2", text: "duplicate", isOwn: false, sentAt: 200 },
      { id: "m3", text: "third", isOwn: true, sentAt: 300 },
    ];

    const merged = mergeMessages(existing, incoming);
    expect(merged.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(merged[1].text).toBe("second");

    // No-op merge preserves array identity.
    expect(mergeMessages(merged, [{ id: "m2", text: "dup", isOwn: false, sentAt: 200 }])).toBe(
      merged,
    );
  });

  it("allows offline chat and knock in every active room state, including connecting/verifying", () => {
    const activeStates: ConnectionState[] = [
      "connecting",
      "waiting",
      "verifying",
      "connected",
      "peer-disconnected",
      "reconnecting",
    ];

    for (const state of activeStates) {
      const caps = getRoomCapabilities(state, false);
      expect(caps.inRoom).toBe(true);
      expect(caps.canChat).toBe(true);
      expect(caps.canKnock).toBe(true);
      expect(caps.canvasDisabled).toBe(state !== "connected");
    }

    expect(getRoomCapabilities("waiting", true).canKnock).toBe(false);

    for (const inactive of ["idle", "closed"] as ConnectionState[]) {
      const caps = getRoomCapabilities(inactive, false);
      expect(caps.inRoom).toBe(false);
      expect(caps.canChat).toBe(false);
      expect(caps.canKnock).toBe(false);
      expect(caps.canvasDisabled).toBe(true);
    }
  });
});
