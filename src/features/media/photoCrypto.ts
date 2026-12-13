export const MAX_PHOTO_DIMENSION = 1440;
export const FALLBACK_PHOTO_DIMENSION = 1080;
export const TARGET_MAX_PHOTO_BYTES = 1_150_000;
export const MAX_MEDIA_CIPHERTEXT_BYTES = 1_500_000;

export type PreparedPhoto = {
  blob: Blob;
  width: number;
  height: number;
  mime: "image/jpeg";
  previewUrl: string;
};

export type EncryptedPhotoResult = {
  ciphertext: ArrayBuffer;
  keyB64: string;
  ivB64: string;
};

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i;
const ALLOWED_DECRYPT_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export function isSupportedImageFile(file: Pick<File, "type" | "name">): boolean {
  const type = file.type.trim().toLowerCase();
  if (type) {
    // Reject SVG (including parameterized types like "image/svg+xml; charset=utf-8").
    if (type.includes("svg")) return false;
    return type.startsWith("image/");
  }
  return IMAGE_EXTENSION_RE.test(file.name);
}

export function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
): { width: number; height: number } {
  const w = Math.max(1, Math.round(srcWidth));
  const h = Math.max(1, Math.round(srcHeight));
  const longest = Math.max(w, h);
  if (longest <= maxDimension) {
    return { width: w, height: h };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

type DecodedImageSource = {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
};

async function decodeImageFile(file: File): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement fallback (e.g. some Safari / HEIC edge cases).
    }
  }

  const tempUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("画像を読み込めませんでした"));
      el.src = tempUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(tempUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(tempUrl);
    throw err;
  }
}

function renderToJpegBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
  quality: number,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return Promise.reject(new Error("画像の変換に失敗しました"));
  }
  // Fill opaque white background so transparent PNG/WebP convert cleanly to JPEG.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("画像の圧縮に失敗しました"));
          return;
        }
        resolve(blob);
      },
      "image/jpeg",
      quality,
    );
  });
}

export async function preparePhotoForUpload(file: File): Promise<PreparedPhoto> {
  if (!isSupportedImageFile(file)) {
    throw new Error("対応していない画像形式です");
  }

  const decoded = await decodeImageFile(file);
  try {
    const attempts: Array<{ maxDim: number; quality: number }> = [
      { maxDim: MAX_PHOTO_DIMENSION, quality: 0.82 },
      { maxDim: MAX_PHOTO_DIMENSION, quality: 0.7 },
      { maxDim: FALLBACK_PHOTO_DIMENSION, quality: 0.7 },
      { maxDim: FALLBACK_PHOTO_DIMENSION, quality: 0.55 },
    ];

    let chosenBlob: Blob | null = null;
    let chosenWidth = decoded.width;
    let chosenHeight = decoded.height;

    for (const attempt of attempts) {
      const dims = computeScaledDimensions(decoded.width, decoded.height, attempt.maxDim);
      const blob = await renderToJpegBlob(decoded.source, dims.width, dims.height, attempt.quality);
      chosenBlob = blob;
      chosenWidth = dims.width;
      chosenHeight = dims.height;
      if (blob.size <= TARGET_MAX_PHOTO_BYTES) {
        break;
      }
    }

    // Reserve headroom for AES-GCM 16-byte auth tag.
    if (!chosenBlob || chosenBlob.size + 16 > MAX_MEDIA_CIPHERTEXT_BYTES) {
      throw new Error("写真のサイズが大きすぎます。別の写真をお試しください");
    }

    const previewUrl = URL.createObjectURL(chosenBlob);
    return {
      blob: chosenBlob,
      width: chosenWidth,
      height: chosenHeight,
      mime: "image/jpeg",
      previewUrl,
    };
  } finally {
    decoded.cleanup();
  }
}

export async function encryptPhotoBytes(bytes: ArrayBuffer): Promise<EncryptedPhotoResult> {
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, tagLength: 128 },
    cryptoKey,
    bytes,
  );
  return {
    ciphertext,
    keyB64: toBase64Url(rawKey),
    ivB64: toBase64Url(iv),
  };
}

export async function decryptPhotoBytes(
  ciphertext: ArrayBuffer,
  keyB64: string,
  ivB64: string,
  mime: string,
): Promise<Blob> {
  if (!ALLOWED_DECRYPT_MIME.has(mime)) {
    throw new Error("Unsupported media MIME type");
  }
  const rawKey = fromBase64Url(keyB64);
  const iv = fromBase64Url(ivB64);
  if (rawKey.byteLength !== 32 || iv.byteLength !== 12) {
    throw new Error("Invalid media key or IV");
  }
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey as BufferSource,
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource, tagLength: 128 },
    cryptoKey,
    ciphertext,
  );
  return new Blob([plaintext], { type: mime });
}

export function formatPhotoSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
