import { describe, it, expect } from "vitest";
import {
  ackPendingMessagesForParticipant,
  ackPendingMessagesWithMedia,
  checkDeviceToken,
  hashDeviceToken,
  upsertDevice,
  isKnockAllowed,
  KNOCK_COOLDOWN_MS,
  listPendingMessagesForParticipant,
} from "./pair-helpers";
import type { PendingMessage } from "./pair-types";

describe("pair-helpers", () => {
  it("register-push path rejects new device registration", () => {
    const result = upsertDevice([], "participant-abcdefghij", null, false);
    expect(result.ok).toBe(false);
    expect(result.devices).toHaveLength(0);
  });

  it("create-session path allows new device registration", () => {
    const result = upsertDevice([], "participant-abcdefghij", null, true);
    expect(result.ok).toBe(true);
    expect(result.devices).toHaveLength(1);
  });

  it("updates push for existing device without allowNew", () => {
    const devices = [
      {
        participantId: "participant-abcdefghij",
        pushSubscription: null,
        registeredAt: 0,
      },
    ];
    const result = upsertDevice(
      devices,
      "participant-abcdefghij",
      { endpoint: "https://push.example", keys: { p256dh: "a", auth: "b" } },
      false,
    );
    expect(result.ok).toBe(true);
    expect(result.devices[0].pushSubscription?.endpoint).toBe("https://push.example");
  });

  it("accepts a device only with the token it registered with", async () => {
    const tokenHash = await hashDeviceToken("token-of-this-device");
    const { devices } = upsertDevice([], "participant-abcdefghij", null, true, tokenHash);
    expect(checkDeviceToken(devices[0], tokenHash)).toBe("ok");
    expect(checkDeviceToken(devices[0], null)).toBe("denied");
    expect(checkDeviceToken(devices[0], await hashDeviceToken("another"))).toBe("denied");
  });

  it("lets a device from before tokens in, and pins the first token it presents", async () => {
    const legacy = {
      participantId: "participant-abcdefghij",
      pushSubscription: null,
      registeredAt: 0,
    };
    expect(checkDeviceToken(legacy, null)).toBe("ok");
    expect(checkDeviceToken(legacy, await hashDeviceToken("first"))).toBe("bind");
  });

  it("enforces knock cooldown", () => {
    const now = Date.now();
    expect(isKnockAllowed(undefined, now)).toBe(true);
    expect(isKnockAllowed(now - KNOCK_COOLDOWN_MS + 1, now)).toBe(false);
    expect(isKnockAllowed(now - KNOCK_COOLDOWN_MS, now)).toBe(true);
  });

  it("rejects third device when full", () => {
    const first = upsertDevice([], "participant-aaaaaaaabbbb", null, true);
    const second = upsertDevice(first.devices, "participant-cccccccddddd", null, true);
    const third = upsertDevice(second.devices, "participant-eeeeeeeeffff", null, true);
    expect(second.ok).toBe(true);
    expect(second.devices).toHaveLength(2);
    expect(third.ok).toBe(false);
  });

  it("lists both own and peer unread pending messages until peer acknowledges", () => {
    const pending: PendingMessage[] = [
      {
        id: "msg-1",
        senderParticipantId: "participant-alice",
        iv: "iv1",
        ciphertext: "ct1",
        createdAt: 1000,
        expiresAt: 9000,
      },
      {
        id: "msg-2",
        senderParticipantId: "participant-bob",
        iv: "iv2",
        ciphertext: "ct2",
        createdAt: 2000,
        expiresAt: 9000,
      },
    ];

    const listed = listPendingMessagesForParticipant(pending);
    expect(listed.map((m) => m.id)).toEqual(["msg-1", "msg-2"]);
  });

  it("only lets the recipient delete messages on ack and keeps sender's own unread messages", () => {
    const pending: PendingMessage[] = [
      {
        id: "msg-1",
        senderParticipantId: "participant-alice",
        iv: "iv1",
        ciphertext: "ct1",
        createdAt: 1000,
        expiresAt: 9000,
      },
      {
        id: "msg-2",
        senderParticipantId: "participant-bob",
        iv: "iv2",
        ciphertext: "ct2",
        createdAt: 2000,
        expiresAt: 9000,
      },
    ];

    // Alice cannot delete her own unread message msg-1, only Bob's msg-2.
    const afterAliceAck = ackPendingMessagesForParticipant(
      pending,
      "participant-alice",
      ["msg-1", "msg-2"],
    );
    expect(afterAliceAck.map((m) => m.id)).toEqual(["msg-1"]);

    // Once Bob genuinely views and acks msg-1, it is removed.
    const afterBobAck = ackPendingMessagesForParticipant(
      afterAliceAck,
      "participant-bob",
      ["msg-1"],
    );
    expect(afterBobAck).toHaveLength(0);
  });

  it("collects associated mediaIds for immediate deletion only when recipient acks", () => {
    const pending: PendingMessage[] = [
      {
        id: "msg-photo-1",
        senderParticipantId: "participant-alice",
        iv: "iv1",
        ciphertext: "ct1",
        createdAt: 1000,
        expiresAt: 9000,
        mediaId: "550e8400-e29b-41d4-a716-446655440001",
      },
      {
        id: "msg-photo-2",
        senderParticipantId: "participant-bob",
        iv: "iv2",
        ciphertext: "ct2",
        createdAt: 2000,
        expiresAt: 9000,
        mediaId: "550e8400-e29b-41d4-a716-446655440002",
      },
    ];

    const aliceAck = ackPendingMessagesWithMedia(
      pending,
      "participant-alice",
      ["msg-photo-1", "msg-photo-2"],
    );
    expect(aliceAck.remaining.map((m) => m.id)).toEqual(["msg-photo-1"]);
    expect(aliceAck.deletedMediaIds).toEqual(["550e8400-e29b-41d4-a716-446655440002"]);

    const bobAck = ackPendingMessagesWithMedia(
      aliceAck.remaining,
      "participant-bob",
      ["msg-photo-1"],
    );
    expect(bobAck.remaining).toHaveLength(0);
    expect(bobAck.deletedMediaIds).toEqual(["550e8400-e29b-41d4-a716-446655440001"]);
  });
});
