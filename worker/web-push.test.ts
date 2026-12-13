import { describe, expect, it, vi } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  buildVapidAuthorization,
  encryptWebPushPayload,
  sendPushNotification,
} from "./web-push";

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data as BufferSource));
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

describe("Web Crypto Web Push (RFC 8291 & RFC 8292)", () => {
  it("builds a verifiable ES256 VAPID JWT", async () => {
    const kp = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;

    const rawPub = new Uint8Array(
      (await crypto.subtle.exportKey("raw", kp.publicKey)) as ArrayBuffer,
    );
    const jwkPriv = (await crypto.subtle.exportKey("jwk", kp.privateKey)) as JsonWebKey;

    const publicKey = base64UrlEncode(rawPub);
    const privateKey = jwkPriv.d!;

    const auth = await buildVapidAuthorization(
      "https://web.push.apple.com/QHxSampleEndpoint",
      { publicKey, privateKey, subject: "mailto:test@example.com" },
      1_700_000_000,
    );

    expect(auth.startsWith("vapid t=")).toBe(true);
    const match = auth.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(match).not.toBeNull();
    const [, jwt, k] = match!;
    expect(k).toBe(publicKey);

    const [h, p, s] = jwt.split(".");
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(p))) as {
      aud: string;
      sub: string;
      exp: number;
    };
    expect(payload.aud).toBe("https://web.push.apple.com");
    expect(payload.sub).toBe("mailto:test@example.com");
    expect(payload.exp).toBe(1_700_000_000 + 12 * 3600);

    const verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      kp.publicKey,
      base64UrlDecode(s) as BufferSource,
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(verified).toBe(true);
  });

  it("encrypts payload in RFC 8291 aes128gcm format that decrypts back cleanly", async () => {
    const uaKeyPair = (await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    )) as CryptoKeyPair;

    const uaPublic = new Uint8Array(
      (await crypto.subtle.exportKey("raw", uaKeyPair.publicKey)) as ArrayBuffer,
    );
    const authSecret = crypto.getRandomValues(new Uint8Array(16));

    const original = JSON.stringify({ title: "wisp", body: "ノックが届きました", url: "/" });
    const encrypted = await encryptWebPushPayload(
      {
        endpoint: "https://fcm.googleapis.com/fcm/send/example",
        keys: {
          p256dh: base64UrlEncode(uaPublic),
          auth: base64UrlEncode(authSecret),
        },
      },
      original,
    );

    // Parse RFC 8188 header
    const salt = encrypted.subarray(0, 16);
    const rs = new DataView(encrypted.buffer, encrypted.byteOffset).getUint32(16, false);
    const idlen = encrypted[20];
    expect(rs).toBe(4096);
    expect(idlen).toBe(65);

    const asPublic = encrypted.subarray(21, 21 + idlen);
    const ciphertext = encrypted.subarray(21 + idlen);

    const asPubKey = await crypto.subtle.importKey(
      "raw",
      asPublic as BufferSource,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    );
    const ecdhSecret = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "ECDH", public: asPubKey } as unknown as Parameters<typeof crypto.subtle.deriveBits>[0],
        uaKeyPair.privateKey,
        256,
      ),
    );

    const enc = new TextEncoder();
    const prkKey = await hmacSha256(authSecret, ecdhSecret);
    const ikm = await hmacSha256(
      prkKey,
      concatBytes(enc.encode("WebPush: info\0"), uaPublic, asPublic, new Uint8Array([0x01])),
    );
    const prk = await hmacSha256(salt, ikm);
    const cek = (
      await hmacSha256(prk, concatBytes(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([0x01])))
    ).subarray(0, 16);
    const nonce = (
      await hmacSha256(prk, concatBytes(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([0x01])))
    ).subarray(0, 12);

    const aesKey = await crypto.subtle.importKey(
      "raw",
      cek as BufferSource,
      { name: "AES-GCM" },
      false,
      ["decrypt"],
    );

    const decrypted = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: nonce as BufferSource },
        aesKey,
        ciphertext as BufferSource,
      ),
    );

    expect(decrypted[decrypted.length - 1]).toBe(0x02);
    const text = new TextDecoder().decode(decrypted.subarray(0, decrypted.length - 1));
    expect(text).toBe(original);
  });

  it("uses redirect: manual, rejects 3xx without following, and never leaks upstream response body text", async () => {
    const kp = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const rawPub = new Uint8Array(
      (await crypto.subtle.exportKey("raw", kp.publicKey)) as ArrayBuffer,
    );
    const jwkPriv = (await crypto.subtle.exportKey("jwk", kp.privateKey)) as JsonWebKey;

    const uaKeyPair = (await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    )) as CryptoKeyPair;
    const uaPublic = new Uint8Array(
      (await crypto.subtle.exportKey("raw", uaKeyPair.publicKey)) as ArrayBuffer,
    );
    const authSecret = crypto.getRandomValues(new Uint8Array(16));

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("INTERNAL_UPSTREAM_SENSITIVE_ERROR_BODY", { status: 502 }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { Location: "https://evil.example/steal" },
        }),
      );

    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/sample",
      keys: {
        p256dh: base64UrlEncode(uaPublic),
        auth: base64UrlEncode(authSecret),
      },
    };
    const vapid = {
      publicKey: base64UrlEncode(rawPub),
      privateKey: jwkPriv.d!,
      subject: "mailto:test@example.com",
    };

    try {
      const result = await sendPushNotification(
        subscription,
        { title: "wisp", body: "test" },
        vapid,
      );

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [, init] = fetchSpy.mock.calls[0];
      expect(init?.redirect).toBe("manual");
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe("Push service HTTP 502");
        expect(result.reason).not.toContain("INTERNAL_UPSTREAM_SENSITIVE_ERROR_BODY");
      }

      const redirectResult = await sendPushNotification(
        subscription,
        { title: "wisp", body: "test" },
        vapid,
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(redirectResult.ok).toBe(false);
      if (!redirectResult.ok) {
        expect(redirectResult.status).toBe(302);
        expect(redirectResult.expired).toBe(false);
      }
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
