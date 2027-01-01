import { describe, it, expect } from "vitest";
import {
  IME_CONFIRM_GUARD_MS,
  MAX_TEXTAREA_HEIGHT,
  PICKER_OPENING_MS,
  SINGLE_LINE_TEXTAREA_HEIGHT,
  computeTextareaHeight,
  shouldSubmitOnKeyDown,
  showsPickerClosed,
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
    expect(computeTextareaHeight(20)).toBe(SINGLE_LINE_TEXTAREA_HEIGHT);
    expect(computeTextareaHeight(34)).toBe(34);
    expect(computeTextareaHeight(78)).toBe(78);
    expect(computeTextareaHeight(160)).toBe(MAX_TEXTAREA_HEIGHT);
  });

  it("does not take a stray touch while the picker opens for its closing", () => {
    const touch = { signal: "input" as const, hasTouchScreen: true };
    expect(showsPickerClosed({ ...touch, sinceOpenedMs: 20 })).toBe(false);
    expect(showsPickerClosed({ ...touch, sinceOpenedMs: PICKER_OPENING_MS - 1 })).toBe(false);
    expect(showsPickerClosed({ ...touch, sinceOpenedMs: PICKER_OPENING_MS })).toBe(true);
  });

  it("trusts returning focus except on phones, whose picker survives an app switch", () => {
    const focus = { signal: "focus" as const, sinceOpenedMs: 5000 };
    expect(showsPickerClosed({ ...focus, hasTouchScreen: false })).toBe(true);
    expect(showsPickerClosed({ ...focus, hasTouchScreen: true })).toBe(false);
  });
});
