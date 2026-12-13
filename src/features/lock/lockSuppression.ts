export const DEFAULT_SUPPRESS_TIMEOUT_MS = 60_000;
export const FOCUS_CLEANUP_DELAY_MS = 500;

export type SuppressionSnapshot = {
  suppressedUntil: number;
  sawHiddenDuringSuppression: boolean;
};

export type ResumeAction = "lock_and_clear" | "clear" | "schedule_cleanup" | "none";

/**
 * Decides what to do when the document becomes visible again.
 * If the app went hidden while suppression was active and the grace window has
 * since elapsed (e.g. mobile OS suspended JS timers in the background), we MUST
 * lock immediately before clearing suppression state.
 */
export function evaluateSuppressionOnVisible(
  state: SuppressionSnapshot,
  now: number,
): ResumeAction {
  if (!state.sawHiddenDuringSuppression) {
    return "none";
  }
  return now >= state.suppressedUntil ? "lock_and_clear" : "clear";
}

/**
 * Decides what to do when `window.focus` fires.
 * - If the app went hidden during suppression: lock immediately if expired, else clear.
 * - If suppression is active without having seen `hidden` (e.g. iOS Safari in-process
 *   file picker cancelled without firing `visibilitychange: hidden` or `cancel`):
 *   schedule a short cleanup timer so the app never stays unprotected.
 */
export function evaluateSuppressionOnFocus(
  state: SuppressionSnapshot,
  now: number,
): ResumeAction {
  if (state.sawHiddenDuringSuppression) {
    return now >= state.suppressedUntil ? "lock_and_clear" : "clear";
  }
  if (state.suppressedUntil > 0) {
    return now >= state.suppressedUntil ? "clear" : "schedule_cleanup";
  }
  return "none";
}
