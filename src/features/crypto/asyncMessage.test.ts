import { describe, it, expect } from "vitest";
import {
  decryptAsyncMessagePayload,
  decryptAsyncText,
  encryptAsyncMessagePayload,
  encryptAsyncText,
} from "./asyncMessage";
import type { WireLinkPreview, WirePhotoMeta, WireReplyReference } from "@/types/protocol";

async function generateTestKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
}

const ROOM = "roomLocator_123456789012345";
const SENDER = "participant_abcdef1234567890";

const SAMPLE_REPLY: WireReplyReference = {
  messageId: "msg-orig-1",
  excerpt: "こんにちは！",
  quotedOwn: false,
  hasPhoto: true,
};

const SAMPLE_PHOTO: WirePhotoMeta = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  key: "A".repeat(43),
  iv: "B".repeat(16),
  mime: "image/jpeg",
  width: 1200,
  height: 900,
  size: 245_000,
};

describe("asyncMessage crypto", () => {
  it("maintains 100% backward compatibility with encryptAsyncText / decryptAsyncText", async () => {
    const key = await generateTestKey();
    const enc = await encryptAsyncText(key, "legacy hello", ROOM, "m-legacy", SENDER);

    const legacyText = await decryptAsyncText(key, enc, ROOM, "m-legacy", SENDER);
    expect(legacyText).toBe("legacy hello");

    const structured = await decryptAsyncMessagePayload(key, enc, ROOM, "m-legacy", SENDER);
    expect(structured).toEqual({ type: "message", text: "legacy hello" });
  });

  it("round-trips structured reply + photo + caption payloads", async () => {
    const key = await generateTestKey();
    const enc = await encryptAsyncMessagePayload(
      key,
      { text: "これ見て！", replyTo: SAMPLE_REPLY, photo: SAMPLE_PHOTO },
      ROOM,
      "m-combo",
      SENDER,
    );

    const dec = await decryptAsyncMessagePayload(key, enc, ROOM, "m-combo", SENDER);
    expect(dec).toEqual({
      type: "message",
      text: "これ見て！",
      replyTo: SAMPLE_REPLY,
      photo: SAMPLE_PHOTO,
    });
  });

  it("supports photo-only messages with empty text", async () => {
    const key = await generateTestKey();
    const enc = await encryptAsyncMessagePayload(
      key,
      { text: "", photo: SAMPLE_PHOTO },
      ROOM,
      "m-photo-only",
      SENDER,
    );

    const dec = await decryptAsyncMessagePayload(key, enc, ROOM, "m-photo-only", SENDER);
    expect(dec).toEqual({
      type: "message",
      text: "",
      photo: SAMPLE_PHOTO,
    });
  });

  it("rejects empty text when no photo is present", async () => {
    const key = await generateTestKey();
    const enc = await encryptAsyncMessagePayload(
      key,
      { text: "" },
      ROOM,
      "m-empty",
      SENDER,
    );

    const dec = await decryptAsyncMessagePayload(key, enc, ROOM, "m-empty", SENDER);
    expect(dec).toBeNull();
  });

  it("rejects decryption if AAD context mismatches", async () => {
    const key = await generateTestKey();
    const enc = await encryptAsyncMessagePayload(
      key,
      { text: "secret", replyTo: SAMPLE_REPLY },
      ROOM,
      "m-1",
      SENDER,
    );

    expect(await decryptAsyncMessagePayload(key, enc, ROOM, "m-2", SENDER)).toBeNull();
    expect(await decryptAsyncMessagePayload(key, enc, ROOM, "m-1", "other_sender_123456")).toBeNull();
    expect(await decryptAsyncMessagePayload(key, enc, "other_room_123456789012", "m-1", SENDER)).toBeNull();
  });

  it("round-trips structured linkPreview payloads inside E2EE ciphertext", async () => {
    const key = await generateTestKey();
    const preview: WireLinkPreview = {
      url: "https://example.com/posts/1",
      title: "Example Post",
      description: "Encrypted link card",
      siteName: "Example",
      imageDataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    };
    const enc = await encryptAsyncMessagePayload(
      key,
      { text: "みてみて https://example.com/posts/1", linkPreview: preview },
      ROOM,
      "m-link",
      SENDER,
    );

    const dec = await decryptAsyncMessagePayload(key, enc, ROOM, "m-link", SENDER);
    expect(dec).toEqual({
      type: "message",
      text: "みてみて https://example.com/posts/1",
      linkPreview: preview,
    });
  });
});
