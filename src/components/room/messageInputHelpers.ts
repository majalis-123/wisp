export const SINGLE_LINE_TEXTAREA_HEIGHT = 34;
export const MAX_TEXTAREA_HEIGHT = 112;
export const IME_CONFIRM_GUARD_MS = 100;

export type KeyDownSubmitContext = {
  key: string;
  shiftKey: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing: boolean;
  keyCode: number;
  composingRef: boolean;
  lastCompositionEndAt: number;
  now: number;
  isCoarsePointer: boolean;
};

export function shouldSubmitOnKeyDown(ctx: KeyDownSubmitContext): boolean {
  if (ctx.key !== "Enter") return false;
  if (ctx.shiftKey || ctx.altKey || ctx.ctrlKey || ctx.metaKey) return false;
  if (ctx.isComposing || ctx.keyCode === 229 || ctx.composingRef) return false;
  if (
    ctx.lastCompositionEndAt > 0 &&
    ctx.now - ctx.lastCompositionEndAt < IME_CONFIRM_GUARD_MS
  ) {
    return false;
  }
  if (ctx.isCoarsePointer) return false;
  return true;
}

export function computeTextareaHeight(scrollHeight: number): {
  height: number;
  overflowY: "hidden" | "auto";
} {
  const clamped = Math.min(
    Math.max(Math.ceil(scrollHeight), SINGLE_LINE_TEXTAREA_HEIGHT),
    MAX_TEXTAREA_HEIGHT,
  );
  return {
    height: clamped,
    overflowY: scrollHeight > MAX_TEXTAREA_HEIGHT ? "auto" : "hidden",
  };
}
