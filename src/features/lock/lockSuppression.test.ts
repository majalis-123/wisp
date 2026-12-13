import { describe, it, expect } from "vitest";
import {
  DEFAULT_SUPPRESS_TIMEOUT_MS,
  evaluateSuppressionOnFocus,
  evaluateSuppressionOnVisible,
} from "./lockSuppression";

describe("lockSuppression", () => {
  it("uses a 60-second suppression timeout", () => {
    expect(DEFAULT_SUPPRESS_TIMEOUT_MS).toBe(60_000);
  });

  it("locks immediately on visibility resume when grace period expired in background", () => {
    const start = 100_000;
    const state = {
      suppressedUntil: start + DEFAULT_SUPPRESS_TIMEOUT_MS,
      sawHiddenDuringSuppression: true,
    };

    // Returning within grace period only clears suppression.
    expect(evaluateSuppressionOnVisible(state, start + 10_000)).toBe("clear");

    // Returning at or after expiration (e.g. mobile OS froze JS timers) MUST lock.
    expect(evaluateSuppressionOnVisible(state, start + DEFAULT_SUPPRESS_TIMEOUT_MS)).toBe(
      "lock_and_clear",
    );
    expect(evaluateSuppressionOnVisible(state, start + DEFAULT_SUPPRESS_TIMEOUT_MS + 30_000)).toBe(
      "lock_and_clear",
    );
  });

  it("locks on window.focus if expired after hidden, and schedules cleanup on in-process cancel", () => {
    const start = 200_000;

    // Expired after hidden -> lock immediately.
    expect(
      evaluateSuppressionOnFocus(
        {
          suppressedUntil: start + DEFAULT_SUPPRESS_TIMEOUT_MS,
          sawHiddenDuringSuppression: true,
        },
        start + DEFAULT_SUPPRESS_TIMEOUT_MS + 1,
      ),
    ).toBe("lock_and_clear");

    // Returned within grace period after hidden -> clear.
    expect(
      evaluateSuppressionOnFocus(
        {
          suppressedUntil: start + DEFAULT_SUPPRESS_TIMEOUT_MS,
          sawHiddenDuringSuppression: true,
        },
        start + 5_000,
      ),
    ).toBe("clear");

    // iOS Safari in-process file picker cancelled without firing visibilitychange: hidden
    // -> schedule short cleanup so suppression does not linger.
    expect(
      evaluateSuppressionOnFocus(
        {
          suppressedUntil: start + DEFAULT_SUPPRESS_TIMEOUT_MS,
          sawHiddenDuringSuppression: false,
        },
        start + 2_000,
      ),
    ).toBe("schedule_cleanup");

    // No active suppression -> do nothing.
    expect(
      evaluateSuppressionOnFocus(
        { suppressedUntil: 0, sawHiddenDuringSuppression: false },
        start + 2_000,
      ),
    ).toBe("none");
  });
});
