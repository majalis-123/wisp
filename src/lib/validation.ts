import {
  ALLOWED_COLORS,
  MAX_MESSAGE_LENGTH,
  MAX_STROKE_POINTS,
  MAX_WIRE_REPLY_EXCERPT_LENGTH,
  PEN_WIDTHS,
  type AllowedColor,
  type Stroke,
  type WirePhotoMeta,
  type WireReplyReference,
} from "@/types/protocol";

export const MAX_WIRE_MEDIA_BYTES = 1_500_000;

export function validateMessage(text: string, hasPhoto = false): string | null {
  const trimmed = text.trim();
  if (!trimmed && !hasPhoto) return "メッセージを入力してください";
  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    return `メッセージは${MAX_MESSAGE_LENGTH}文字以内です`;
  }
  return null;
}

const ALLOWED_WIDTHS = PEN_WIDTHS;

export function isValidReceivedMessage(text: unknown, hasPhoto = false): text is string {
  if (typeof text !== "string") return false;
  if (text.length > MAX_MESSAGE_LENGTH) return false;
  if (hasPhoto) return true;
  return text.length > 0;
}

export function isValidWireReplyReference(value: unknown): value is WireReplyReference {
  if (!value || typeof value !== "object") return false;
  const ref = value as Record<string, unknown>;
  if (typeof ref.messageId !== "string" || ref.messageId.length === 0 || ref.messageId.length > 128) {
    return false;
  }
  if (typeof ref.excerpt !== "string" || ref.excerpt.length > MAX_WIRE_REPLY_EXCERPT_LENGTH) {
    return false;
  }
  if (typeof ref.quotedOwn !== "boolean") {
    return false;
  }
  if (ref.hasPhoto !== undefined && typeof ref.hasPhoto !== "boolean") {
    return false;
  }
  return true;
}

export function isValidWirePhotoMeta(value: unknown): value is WirePhotoMeta {
  if (!value || typeof value !== "object") return false;
  const meta = value as Record<string, unknown>;
  if (typeof meta.id !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(meta.id)) {
    return false;
  }
  if (typeof meta.key !== "string" || !/^[A-Za-z0-9_-]{32,64}$/.test(meta.key)) {
    return false;
  }
  if (typeof meta.iv !== "string" || !/^[A-Za-z0-9_-]{12,32}$/.test(meta.iv)) {
    return false;
  }
  if (typeof meta.mime !== "string" || !/^image\/(jpeg|png|webp|gif)$/.test(meta.mime)) {
    return false;
  }
  if (
    typeof meta.width !== "number" ||
    !Number.isInteger(meta.width) ||
    meta.width < 1 ||
    meta.width > 10_000
  ) {
    return false;
  }
  if (
    typeof meta.height !== "number" ||
    !Number.isInteger(meta.height) ||
    meta.height < 1 ||
    meta.height > 10_000
  ) {
    return false;
  }
  if (
    typeof meta.size !== "number" ||
    !Number.isInteger(meta.size) ||
    meta.size < 1 ||
    meta.size > MAX_WIRE_MEDIA_BYTES
  ) {
    return false;
  }
  return true;
}

export function isValidReceivedStroke(stroke: unknown): stroke is Stroke {
  if (!stroke || typeof stroke !== "object") return false;
  const s = stroke as Stroke;
  if (typeof s.id !== "string" || s.id.length === 0) return false;
  if (!ALLOWED_COLORS.includes(s.color as AllowedColor)) return false;
  if (
    typeof s.width !== "number" ||
    !ALLOWED_WIDTHS.includes(s.width as (typeof ALLOWED_WIDTHS)[number])
  ) {
    return false;
  }
  if (!Array.isArray(s.points) || s.points.length === 0 || s.points.length > MAX_STROKE_POINTS) {
    return false;
  }
  for (const point of s.points) {
    if (typeof point.x !== "number" || typeof point.y !== "number") return false;
    if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return false;
  }
  return true;
}

export function normalizeCoordinate(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}
