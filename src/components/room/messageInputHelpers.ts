export const SINGLE_LINE_TEXTAREA_HEIGHT = 34;
export const MAX_TEXTAREA_HEIGHT = 112;
export const IME_CONFIRM_GUARD_MS = 100;
export const PICKER_OPENING_MS = 1500;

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

export function computeTextareaHeight(scrollHeight: number): number {
  return Math.min(
    Math.max(Math.ceil(scrollHeight), SINGLE_LINE_TEXTAREA_HEIGHT),
    MAX_TEXTAREA_HEIGHT,
  );
}

/**
 * Whether something that happened on the page shows that the photo picker is
 * gone, for browsers that close it without an event. A wrong yes deletes
 * messages nobody saw; a wrong no only shows a read message once more.
 */
export function showsPickerClosed(ctx: {
  signal: "input" | "focus";
  sinceOpenedMs: number;
  hasTouchScreen: boolean;
}): boolean {
  // A stray touch can still reach the page before the picker covers it.
  if (ctx.sinceOpenedMs < PICKER_OPENING_MS) return false;
  // On phones the picker is a screen of its own. Leaving the app and coming back
  // can hand the page its focus while the picker is still open.
  return ctx.signal === "input" || !ctx.hasTouchScreen;
}
