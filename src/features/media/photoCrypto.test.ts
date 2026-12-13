import { describe, it, expect } from "vitest";
import {
  computeScaledDimensions,
  decryptPhotoBytes,
  encryptPhotoBytes,
  formatPhotoSize,
  isSupportedImageFile,
} from "./photoCrypto";

describe("photoCrypto", () => {
  it("encrypts and decrypts binary photo bytes with AES-GCM round-trip", async () => {
    const original = new Uint8Array(4096);
    for (let i = 0; i < original.length; i++) {
      original[i] = (i * 31 + 7) & 0xff;
    }

    const encrypted = await encryptPhotoBytes(original.buffer);
    expect(encrypted.ciphertext.byteLength).toBe(original.byteLength + 16);
    expect(encrypted.keyB64.length).toBe(43);
    expect(encrypted.ivB64.length).toBe(16);

    const decryptedBlob = await decryptPhotoBytes(
      encrypted.ciphertext,
      encrypted.keyB64,
      encrypted.ivB64,
      "image/jpeg",
    );
    expect(decryptedBlob.type).toBe("image/jpeg");
    const decryptedBytes = new Uint8Array(await decryptedBlob.arrayBuffer());
    expect(decryptedBytes).toEqual(original);
  });

  it("rejects tampered ciphertext or wrong key", async () => {
    const original = new TextEncoder().encode("fake-jpeg-bytes").buffer;
    const encrypted = await encryptPhotoBytes(original);

    const tampered = new Uint8Array(encrypted.ciphertext.slice(0));
    tampered[0] ^= 0xff;

    await expect(
      decryptPhotoBytes(tampered.buffer, encrypted.keyB64, encrypted.ivB64, "image/jpeg"),
    ).rejects.toThrow();

    const other = await encryptPhotoBytes(original);
    await expect(
      decryptPhotoBytes(encrypted.ciphertext, other.keyB64, encrypted.ivB64, "image/jpeg"),
    ).rejects.toThrow();
  });

  it("rejects non-allowlisted MIME types inside decryptPhotoBytes", async () => {
    const original = new TextEncoder().encode("<svg onload=alert(1)>").buffer;
    const encrypted = await encryptPhotoBytes(original);

    for (const badMime of [
      "image/svg+xml",
      "image/svg+xml; charset=utf-8",
      "text/html",
      "application/javascript",
      "image/jpeg; charset=utf-8",
    ]) {
      await expect(
        decryptPhotoBytes(encrypted.ciphertext, encrypted.keyB64, encrypted.ivB64, badMime),
      ).rejects.toThrow("Unsupported media MIME type");
    }
  });

  it("validates supported image files and rejects SVG (including charset) / non-images", () => {
    expect(isSupportedImageFile({ type: "image/jpeg", name: "photo.jpg" })).toBe(true);
    expect(isSupportedImageFile({ type: "image/png", name: "shot.png" })).toBe(true);
    expect(isSupportedImageFile({ type: "", name: "IMG_0001.HEIC" })).toBe(true);
    expect(isSupportedImageFile({ type: "image/svg+xml", name: "xss.svg" })).toBe(false);
    expect(isSupportedImageFile({ type: "image/svg+xml; charset=utf-8", name: "xss.svg" })).toBe(
      false,
    );
    expect(isSupportedImageFile({ type: "image/svg+xml", name: "disguised.jpg" })).toBe(false);
    expect(isSupportedImageFile({ type: "application/pdf", name: "doc.pdf" })).toBe(false);
    expect(isSupportedImageFile({ type: "application/pdf", name: "spoofed.jpg" })).toBe(false);
  });

  it("scales dimensions proportionally without upscaling", () => {
    expect(computeScaledDimensions(800, 600, 1440)).toEqual({ width: 800, height: 600 });
    expect(computeScaledDimensions(2880, 2160, 1440)).toEqual({ width: 1440, height: 1080 });
    expect(computeScaledDimensions(1500, 3000, 1440)).toEqual({ width: 720, height: 1440 });
  });

  it("formats photo sizes cleanly", () => {
    expect(formatPhotoSize(512)).toBe("512 B");
    expect(formatPhotoSize(128 * 1024)).toBe("128 KB");
    expect(formatPhotoSize(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });
});
