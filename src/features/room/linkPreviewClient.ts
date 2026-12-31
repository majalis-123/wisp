import {
  MAX_LINK_PREVIEW_IMAGE_DATA_URL_LENGTH,
  type WireLinkPreview,
} from "@/types/protocol";
import { isValidWireLinkPreview } from "@/lib/validation";
import type { PairCredentials } from "@/features/pair/pairApi";

type RawLinkPreviewApiResponse = {
  preview: {
    url: string;
    title: string;
    description?: string;
    siteName?: string;
    image?: {
      mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
      base64: string;
    };
  } | null;
};

// Worker budget is 4.5s; leave extra room for mobile RTT and large preview JSON
// (Instagram thumbnails can be ~1 MB before client-side compression).
const PREVIEW_REQUEST_TIMEOUT_MS = 8000;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image decode failed"));
    img.src = src;
  });
}

async function compressThumbnailDataUrl(
  mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif",
  base64: string,
): Promise<string | undefined> {
  const originalDataUrl = `data:${mime};base64,${base64}`;
  if (originalDataUrl.length <= MAX_LINK_PREVIEW_IMAGE_DATA_URL_LENGTH) {
    return originalDataUrl;
  }

  if (typeof document === "undefined") {
    return undefined;
  }

  try {
    const img = await loadImageElement(originalDataUrl);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (srcW < 1 || srcH < 1) return undefined;

    const attempts: Array<{ maxWidth: number; quality: number }> = [
      { maxWidth: 480, quality: 0.72 },
      { maxWidth: 360, quality: 0.6 },
      { maxWidth: 280, quality: 0.5 },
    ];

    for (const { maxWidth, quality } of attempts) {
      const scale = Math.min(1, maxWidth / srcW);
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return undefined;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const encoded = canvas.toDataURL("image/jpeg", quality);
      if (encoded.length <= MAX_LINK_PREVIEW_IMAGE_DATA_URL_LENGTH) {
        return encoded;
      }
    }
  } catch {
    return undefined;
  }

  return undefined;
}

/**
 * Fetches OGP metadata from the authenticated Worker endpoint and compresses
 * any thumbnail into a compact data URL so the entire preview rides inside the
 * E2EE message payload without leaking recipient IP or loosening CSP.
 */
export async function fetchWireLinkPreview(
  creds: PairCredentials,
  url: string,
): Promise<WireLinkPreview | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PREVIEW_REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch("/api/link-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        roomLocator: creds.roomLocator,
        admissionVerifier: creds.admissionVerifier,
        participantId: creds.participantId,
        deviceToken: creds.deviceToken,
        url,
      }),
    });
    if (!res.ok) return null;

    const data = (await res.json()) as RawLinkPreviewApiResponse;
    const raw = data.preview;
    if (!raw) return null;

    const imageDataUrl = raw.image
      ? await compressThumbnailDataUrl(raw.image.mime, raw.image.base64)
      : undefined;

    const candidate: WireLinkPreview = {
      url: raw.url,
      title: raw.title,
      ...(raw.description ? { description: raw.description } : {}),
      ...(raw.siteName ? { siteName: raw.siteName } : {}),
      ...(imageDataUrl ? { imageDataUrl } : {}),
    };

    return isValidWireLinkPreview(candidate) ? candidate : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
