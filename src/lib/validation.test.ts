import { describe, it, expect } from "vitest";
import {
  isValidReceivedMessage,
  isValidReceivedStroke,
  isValidWireLinkPreview,
  isValidWirePhotoMeta,
  isValidWireReplyReference,
  isValidWatchPlayback,
  isValidYoutubeVideoId,
  validateMessage,
} from "@/lib/validation";

describe("received payload validation", () => {
  it("validates received messages (text-only and photo-only)", () => {
    expect(isValidReceivedMessage("hello")).toBe(true);
    expect(isValidReceivedMessage("")).toBe(false);
    expect(isValidReceivedMessage("", true)).toBe(true);
    expect(isValidReceivedMessage("caption", true)).toBe(true);
    expect(isValidReceivedMessage("x".repeat(1000))).toBe(true);
    expect(isValidReceivedMessage("x".repeat(1001))).toBe(false);
    expect(isValidReceivedMessage("x".repeat(1001), true)).toBe(false);
  });

  it("validates outgoing messages with optional photo", () => {
    expect(validateMessage("hello")).toBeNull();
    expect(validateMessage("   ")).not.toBeNull();
    expect(validateMessage("   ", true)).toBeNull();
    expect(validateMessage("x".repeat(1000))).toBeNull();
    expect(validateMessage("x".repeat(1001), true)).not.toBeNull();
  });

  it("validates wire link previews and rejects unsafe URLs or SVG data URLs", () => {
    const valid = {
      url: "https://example.com/article",
      title: "Sample Article",
      description: "Summary text",
      siteName: "Example",
      imageDataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    };
    expect(isValidWireLinkPreview(valid)).toBe(true);
    expect(isValidWireLinkPreview({ url: "https://example.com", title: "Minimal" })).toBe(true);
    expect(isValidWireLinkPreview({ ...valid, url: "javascript:alert(1)" })).toBe(false);
    expect(
      isValidWireLinkPreview({
        ...valid,
        imageDataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      }),
    ).toBe(false);
    expect(
      isValidWireLinkPreview({
        ...valid,
        imageDataUrl: `data:image/jpeg;base64,${"A".repeat(40_000)}`,
      }),
    ).toBe(false);
    expect(isValidWireLinkPreview({ ...valid, title: "" })).toBe(false);
  });

  it("validates wire reply references", () => {
    expect(
      isValidWireReplyReference({
        messageId: "msg-1",
        excerpt: "こんにちは",
        quotedOwn: true,
        hasPhoto: false,
      }),
    ).toBe(true);

    expect(
      isValidWireReplyReference({
        messageId: "",
        excerpt: "hi",
        quotedOwn: true,
      }),
    ).toBe(false);

    expect(
      isValidWireReplyReference({
        messageId: "m".repeat(129),
        excerpt: "hi",
        quotedOwn: true,
      }),
    ).toBe(false);

    expect(
      isValidWireReplyReference({
        messageId: "msg-1",
        excerpt: "x".repeat(121),
        quotedOwn: false,
      }),
    ).toBe(false);

    expect(
      isValidWireReplyReference({
        messageId: "msg-1",
        excerpt: "hi",
        quotedOwn: "yes",
      }),
    ).toBe(false);
  });

  it("validates wire photo metadata", () => {
    const valid = {
      id: "550e8400-e29b-41d4-a716-446655440000",
      key: "A".repeat(43),
      iv: "B".repeat(16),
      mime: "image/jpeg",
      width: 1440,
      height: 1080,
      size: 512_000,
    };

    expect(isValidWirePhotoMeta(valid)).toBe(true);
    expect(isValidWirePhotoMeta({ ...valid, mime: "image/svg+xml" })).toBe(false);
    expect(isValidWirePhotoMeta({ ...valid, size: 1_500_001 })).toBe(false);
    expect(isValidWirePhotoMeta({ ...valid, size: 0 })).toBe(false);
    expect(isValidWirePhotoMeta({ ...valid, width: 0 })).toBe(false);
    expect(isValidWirePhotoMeta({ ...valid, id: "../etc/passwd" })).toBe(false);
    expect(isValidWirePhotoMeta({ ...valid, key: "short" })).toBe(false);
  });

  it("validates YouTube watch playback payloads", () => {
    expect(isValidYoutubeVideoId("dQw4w9WgXcQ")).toBe(true);
    expect(isValidYoutubeVideoId("short")).toBe(false);
    expect(
      isValidWatchPlayback({
        videoId: "dQw4w9WgXcQ",
        playing: true,
        currentTime: 12.5,
        updatedAt: Date.now(),
      }),
    ).toBe(true);
    expect(
      isValidWatchPlayback({
        videoId: "dQw4w9WgXcQ",
        playing: true,
        currentTime: -1,
        updatedAt: Date.now(),
      }),
    ).toBe(false);
  });

  it("validates received strokes", () => {
    expect(
      isValidReceivedStroke({
        id: "stroke-1",
        senderSessionId: "sess",
        color: "#e8e8e8",
        width: 4,
        points: [{ x: 0.5, y: 0.5 }],
      }),
    ).toBe(true);
    expect(
      isValidReceivedStroke({
        id: "stroke-1",
        senderSessionId: "sess",
        color: "#000000",
        width: 4,
        points: [{ x: 0.5, y: 0.5 }],
      }),
    ).toBe(false);
    expect(
      isValidReceivedStroke({
        id: "stroke-1",
        senderSessionId: "sess",
        color: "#e8e8e8",
        width: 3,
        points: [{ x: 0.5, y: 0.5 }],
      }),
    ).toBe(false);
  });
});
