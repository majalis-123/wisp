import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  isAllowedPushEndpoint,
  isValidAdmissionVerifier,
  isValidCipherPair,
  isValidFrameSize,
  isValidMediaId,
  isValidMessageId,
  isValidParticipantId,
  isValidPushSubscription,
  isValidRoomLocator,
  readBytesWithLimit,
  readTextWithLimit,
  timingSafeEqualStr,
} from "./validation";
import { securityHeaders } from "./security-headers";

function createChunkedRequest(chunks: Uint8Array[], headers?: Record<string, string>): Request {
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
      } else {
        controller.close();
      }
    },
  });
  return new Request("https://example.test/upload", {
    method: "POST",
    headers,
    body: stream,
    // @ts-expect-error duplex is required by Node/Undici fetch for ReadableStream bodies
    duplex: "half",
  });
}

describe("worker validation", () => {
  it("validates room locator format", () => {
    expect(isValidRoomLocator("abcdefghijklmnopqrst")).toBe(true);
    expect(isValidRoomLocator("short")).toBe(false);
  });

  it("validates admission verifier format", () => {
    expect(isValidAdmissionVerifier("abcdefghijklmnopqrst")).toBe(true);
    expect(isValidAdmissionVerifier("")).toBe(false);
  });

  it("validates participant id format", () => {
    expect(isValidParticipantId("abcdefghijklmnop")).toBe(true);
    expect(isValidParticipantId("short")).toBe(false);
  });

  it("validates frame size", () => {
    expect(isValidFrameSize("{}")).toBe(true);
    expect(isValidFrameSize("x".repeat(70_000))).toBe(false);
  });

  it("compares strings in constant time", () => {
    expect(timingSafeEqualStr("secret-token-123", "secret-token-123")).toBe(true);
    expect(timingSafeEqualStr("secret-token-123", "secret-token-124")).toBe(false);
    expect(timingSafeEqualStr("short", "much-longer-token")).toBe(false);
  });

  it("enforces push endpoint allowlist and blocks SSRF and staging hosts", () => {
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QHxToken")).toBe(true);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://wns2-bl2p.notify.windows.com/w/?token=abc")).toBe(true);

    // Block staging host, SSRF targets, non-HTTPS, ports, credentials, and lookalike hosts
    expect(isAllowedPushEndpoint("https://updates-autopush.stage.mozaws.net/wpush/v2/abc")).toBe(false);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isAllowedPushEndpoint("https://localhost/internal")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example/hook")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com:8443/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://user:pass@fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://notpush.apple.com/abc")).toBe(false);
  });

  it("validates full push subscription structure", () => {
    const valid = {
      endpoint: "https://web.push.apple.com/QHxSample",
      keys: {
        p256dh: "B".repeat(87),
        auth: "A".repeat(22),
      },
    };
    expect(isValidPushSubscription(valid)).toBe(true);
    expect(isValidPushSubscription({ ...valid, endpoint: "https://evil.example/" })).toBe(false);
    expect(isValidPushSubscription({ ...valid, keys: { p256dh: "short", auth: "A".repeat(22) } })).toBe(false);
    expect(isValidPushSubscription(null)).toBe(false);
  });

  it("validates async message id and cipher pair", () => {
    expect(isValidMessageId("msg_01-ABC")).toBe(true);
    expect(isValidMessageId("")).toBe(false);
    expect(isValidMessageId("bad id with spaces")).toBe(false);
    expect(isValidCipherPair("abcdefghijkl", "ciphertext_1234")).toBe(true);
    expect(isValidCipherPair("short", "ciphertext")).toBe(false);
    expect(isValidCipherPair("abcdefghijkl", "bad/cipher+chars==")).toBe(false);
  });

  it("validates media id format", () => {
    expect(isValidMediaId("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isValidMediaId("media_12345678")).toBe(true);
    expect(isValidMediaId("short")).toBe(false);
    expect(isValidMediaId("../escape")).toBe(false);
    expect(isValidMediaId(null)).toBe(false);
  });

  it("enforces tightened CSP identically in public/_headers and worker securityHeaders", () => {
    const workerCsp = securityHeaders()["Content-Security-Policy"];
    expect(workerCsp).toContain("connect-src 'self';");
    expect(workerCsp).not.toContain("ws:");
    expect(workerCsp).not.toContain("wss:");
    expect(workerCsp).toContain("img-src 'self' data: blob:;");
    expect(workerCsp).toContain("frame-src https://www.youtube-nocookie.com;");
    expect(workerCsp).not.toContain("i.ytimg.com");
    expect(workerCsp).toContain("form-action 'self';");
    expect(workerCsp).toContain("worker-src 'self'");
    expect(securityHeaders()["Referrer-Policy"]).toBe(
      "strict-origin-when-cross-origin",
    );

    const headersFile = fs.readFileSync(
      path.resolve(process.cwd(), "public/_headers"),
      "utf8",
    );
    const match = headersFile.match(/Content-Security-Policy:\s*(.+)/);
    expect(match).not.toBeNull();
    expect(match![1].trim()).toBe(workerCsp);
    expect(headersFile).toContain(
      "Referrer-Policy: strict-origin-when-cross-origin",
    );
  });

  describe("readBytesWithLimit & readTextWithLimit", () => {
    it("reads valid bodies within limit", async () => {
      const req = new Request("https://example.test/api", {
        method: "POST",
        headers: { "Content-Length": "13" },
        body: JSON.stringify({ a: 12345 }),
      });
      const res = await readTextWithLimit(req, 64);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data).toBe(JSON.stringify({ a: 12345 }));
      }
    });

    it("rejects invalid Content-Length with 400", async () => {
      for (const badLen of ["-1", "abc", "12.5", "10, 10", ""]) {
        const req = new Request("https://example.test/api", {
          method: "POST",
          headers: { "Content-Length": badLen },
          body: "hi",
        });
        const res = await readBytesWithLimit(req, 1024);
        expect(res).toEqual({ ok: false, status: 400, error: "Invalid Content-Length" });
      }
    });

    it("rejects declared oversized Content-Length with 413 without reading body", async () => {
      let pulled = false;
      const stream = new ReadableStream<Uint8Array>(
        {
          pull() {
            pulled = true;
          },
        },
        { highWaterMark: 0 },
      );
      const req = new Request("https://example.test/upload", {
        method: "POST",
        headers: { "Content-Length": "2000" },
        body: stream,
        // @ts-expect-error duplex required by Node fetch
        duplex: "half",
      });
      const res = await readBytesWithLimit(req, 1024);
      expect(res).toEqual({ ok: false, status: 413, error: "Payload too large" });
      expect(pulled).toBe(false);
      expect(req.bodyUsed).toBe(false);
    });

    it("rejects chunked body exceeding limit without Content-Length with 413", async () => {
      const req = createChunkedRequest([
        new Uint8Array(400),
        new Uint8Array(400),
        new Uint8Array(400),
      ]);
      const res = await readBytesWithLimit(req, 1000);
      expect(res).toEqual({ ok: false, status: 413, error: "Payload too large" });
    });

    it("accepts chunked body exactly at limit without Content-Length", async () => {
      const req = createChunkedRequest([
        new Uint8Array([1, 2, 3]),
        new Uint8Array([4, 5]),
      ]);
      const res = await readBytesWithLimit(req, 5);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(Array.from(res.data)).toEqual([1, 2, 3, 4, 5]);
      }
    });
  });
});
