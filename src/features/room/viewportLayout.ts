export const KEYBOARD_THRESHOLD_PX = 80;
export const VIEWPORT_EPSILON_PX = 2;
export const WIDTH_CHANGE_THRESHOLD_PX = 40;
export const TAP_DISMISS_MAX_MOVE_PX = 10;
export const TAP_DISMISS_MAX_DURATION_MS = 400;

export function shouldDismissKeyboardOnTap(params: {
  dx: number;
  dy: number;
  durationMs: number;
  hasSelection: boolean;
}): boolean {
  if (params.hasSelection) return false;
  if (params.durationMs < 0 || params.durationMs > TAP_DISMISS_MAX_DURATION_MS) {
    return false;
  }
  return Math.hypot(params.dx, params.dy) <= TAP_DISMISS_MAX_MOVE_PX;
}

export type ViewportMetrics = {
  innerHeight: number;
  innerWidth: number;
  vvHeight: number;
  vvWidth: number;
  vvOffsetTop: number;
  inputFocused: boolean;
  hasVisualViewport: boolean;
};

export type ViewportTrackerState = {
  baselineHeight: number;
  lastWidth: number;
};

export type ViewportLayoutResult = {
  keyboardOpen: boolean;
  pinViewport: boolean;
  top: number;
  height: number;
  nextState: ViewportTrackerState;
};

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

export function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    tagName?: string;
    type?: string;
    isContentEditable?: boolean;
  };
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const type = (el.type ?? "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

export function createInitialViewportState(
  innerHeight: number,
  innerWidth: number,
  vvHeight?: number,
  vvWidth?: number,
): ViewportTrackerState {
  return {
    baselineHeight: Math.max(innerHeight, vvHeight ?? innerHeight),
    lastWidth: Math.round(vvWidth ?? innerWidth),
  };
}

export type StandaloneShortMetrics = {
  isStandalone: boolean;
  keyboardOpen: boolean;
  screenWidth: number;
  screenHeight: number;
  innerWidth: number;
  innerHeight: number;
};

/**
 * Detects the iOS standalone PWA bug where WebKit reports innerHeight shorter
 * than screen.height by the top status-bar inset (~47-62pt) in portrait mode.
 * While that deficit exists, the bottom of the fixed shell is already above the
 * home indicator, so adding safe-area-inset-bottom again creates double space.
 */
export function isStandaloneViewportShort(m: StandaloneShortMetrics): boolean {
  if (!m.isStandalone || m.keyboardOpen) return false;
  if (m.screenHeight <= m.screenWidth) return false;
  if (Math.abs(m.screenWidth - m.innerWidth) > VIEWPORT_EPSILON_PX) return false;
  const deficit = m.screenHeight - m.innerHeight;
  return deficit >= 40 && deficit <= 100;
}

export function computeViewportLayout(
  metrics: ViewportMetrics,
  state: ViewportTrackerState,
): ViewportLayoutResult {
  const effectiveVvHeight = metrics.hasVisualViewport
    ? metrics.vvHeight
    : metrics.innerHeight;
  const effectiveOffsetTop = metrics.hasVisualViewport ? metrics.vvOffsetTop : 0;
  const currentWidth = Math.round(
    metrics.hasVisualViewport ? metrics.vvWidth : metrics.innerWidth,
  );

  let baselineHeight = state.baselineHeight;
  let lastWidth = state.lastWidth;

  const roundedTop = Math.max(0, Math.round(effectiveOffsetTop));
  const roundedHeight = Math.max(0, Math.round(effectiveVvHeight));
  const heightDiff = Math.abs(metrics.innerHeight - effectiveVvHeight);

  if (Math.abs(currentWidth - lastWidth) > WIDTH_CHANGE_THRESHOLD_PX) {
    baselineHeight = Math.max(metrics.innerHeight, effectiveVvHeight);
    lastWidth = currentWidth;
  } else if (!metrics.inputFocused) {
    if (heightDiff <= VIEWPORT_EPSILON_PX && roundedTop === 0) {
      baselineHeight = Math.max(metrics.innerHeight, effectiveVvHeight);
    } else {
      baselineHeight = Math.max(
        baselineHeight,
        metrics.innerHeight,
        effectiveVvHeight,
      );
    }
  }

  const iosDelta = metrics.innerHeight - effectiveVvHeight;
  const androidDelta = metrics.inputFocused
    ? baselineHeight - effectiveVvHeight
    : 0;
  const keyboardOpen =
    iosDelta > KEYBOARD_THRESHOLD_PX || androidDelta > KEYBOARD_THRESHOLD_PX;

  // Pin only while the keyboard is open. A non-zero offsetTop with the
  // keyboard closed (iOS toolbar / visual viewport shift) must not shrink the
  // shell, or the page background shows as a band under the composer.
  const pinViewport = metrics.hasVisualViewport && keyboardOpen;

  return {
    keyboardOpen,
    pinViewport,
    top: roundedTop,
    height: roundedHeight,
    nextState: {
      baselineHeight,
      lastWidth,
    },
  };
}
