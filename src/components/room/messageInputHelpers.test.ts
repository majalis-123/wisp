import { describe, it, expect } from "vitest";
import {
  IME_CONFIRM_GUARD_MS,
  MAX_TEXTAREA_HEIGHT,
  SINGLE_LINE_TEXTAREA_HEIGHT,
  computeTextareaHeight,
  shouldSubmitOnKeyDown,
} from "./messageInputHelpers";

describe("messageInputHelpers", () => {
  const baseDesktopEnter = {
    key: "Enter",
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 13,
    composingRef: false,
    lastCompositionEndAt: 0,
    now: 1000,
    isCoarsePointer: false,
  };

  it("submits on desktop Enter without modifiers", () => {
    expect(shouldSubmitOnKeyDown(baseDesktopEnter)).toBe(true);
  });

  it("allows newline on Shift+Enter and non-Enter keys", () => {
    expect(shouldSubmitOnKeyDown({ ...baseDesktopEnter, shiftKey: true })).toBe(false);
    expect(shouldSubmitOnKeyDown({ ...baseDesktopEnter, key: "a" })).toBe(false);
  });

  it("does not submit on Enter for coarse-pointer (mobile touch) devices", () => {
    expect(shouldSubmitOnKeyDown({ ...baseDesktopEnter, isCoarsePointer: true })).toBe(
      false,
    );
  });

  it("blocks submit during IME composition and WebKit post-compositionend quirk", () => {
    expect(shouldSubmitOnKeyDown({ ...baseDesktopEnter, isComposing: true })).toBe(false);
    expect(shouldSubmitOnKeyDown({ ...baseDesktopEnter, keyCode: 229 })).toBe(false);
    expect(shouldSubmitOnKeyDown({ ...baseDesktopEnter, composingRef: true })).toBe(false);

    // Safari fires compositionend right before keydown(Enter) with isComposing === false.
    expect(
      shouldSubmitOnKeyDown({
        ...baseDesktopEnter,
        lastCompositionEndAt: 1000,
        now: 1000 + IME_CONFIRM_GUARD_MS - 1,
      }),
    ).toBe(false);

    // Deliberate Enter after guard window submits normally.
    expect(
      shouldSubmitOnKeyDown({
        ...baseDesktopEnter,
        lastCompositionEndAt: 1000,
        now: 1000 + IME_CONFIRM_GUARD_MS + 10,
      }),
    ).toBe(true);
  });

  it("clamps textarea height cleanly between single-line and max height", () => {
    expect(computeTextareaHeight(20)).toEqual({
      height: SINGLE_LINE_TEXTAREA_HEIGHT,
      overflowY: "hidden",
    });
    expect(computeTextareaHeight(34)).toEqual({
      height: 34,
      overflowY: "hidden",
    });
    expect(computeTextareaHeight(78)).toEqual({
      height: 78,
      overflowY: "hidden",
    });
    expect(computeTextareaHeight(160)).toEqual({
      height: MAX_TEXTAREA_HEIGHT,
      overflowY: "auto",
    });
  });
});
