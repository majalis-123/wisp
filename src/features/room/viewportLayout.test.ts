import { describe, it, expect } from "vitest";
import {
  computeViewportLayout,
  createInitialViewportState,
  isEditableElement,
  isStandaloneViewportShort,
  shouldDismissKeyboardOnTap,
} from "./viewportLayout";

describe("viewportLayout", () => {
  it("detects iOS keyboard open and pins shell to visualViewport rect", () => {
    const initial = createInitialViewportState(844, 390, 844, 390);
    const res = computeViewportLayout(
      {
        innerHeight: 844,
        innerWidth: 390,
        vvHeight: 508,
        vvWidth: 390,
        vvOffsetTop: 24.4,
        inputFocused: true,
        hasVisualViewport: true,
      },
      initial,
    );

    expect(res.keyboardOpen).toBe(true);
    expect(res.pinViewport).toBe(true);
    expect(res.top).toBe(24);
    expect(res.height).toBe(508);
    // Baseline stays preserved while input is focused.
    expect(res.nextState.baselineHeight).toBe(844);
  });

  it("detects Android Chrome interactive-widget=resizes-content keyboard open via baselineHeight", () => {
    const initial = createInitialViewportState(800, 393, 800, 393);

    // On Android with resizes-content, innerHeight and vvHeight both shrink together.
    const opened = computeViewportLayout(
      {
        innerHeight: 460,
        innerWidth: 393,
        vvHeight: 460,
        vvWidth: 393,
        vvOffsetTop: 0,
        inputFocused: true,
        hasVisualViewport: true,
      },
      initial,
    );

    expect(opened.keyboardOpen).toBe(true);
    expect(opened.pinViewport).toBe(true);
    expect(opened.top).toBe(0);
    expect(opened.height).toBe(460);
    expect(opened.nextState.baselineHeight).toBe(800);

    // User dismisses keyboard via Android back button while textarea still holds focus.
    const dismissedWhileFocused = computeViewportLayout(
      {
        innerHeight: 800,
        innerWidth: 393,
        vvHeight: 800,
        vvWidth: 393,
        vvOffsetTop: 0,
        inputFocused: true,
        hasVisualViewport: true,
      },
      opened.nextState,
    );

    expect(dismissedWhileFocused.keyboardOpen).toBe(false);
    expect(dismissedWhileFocused.pinViewport).toBe(false);
  });

  it("unpins viewport when keyboard is closed, offsetTop is 0, and height delta <= 2px", () => {
    const initial = createInitialViewportState(844, 390, 844, 390);
    const res = computeViewportLayout(
      {
        innerHeight: 844,
        innerWidth: 390,
        vvHeight: 843,
        vvWidth: 390,
        vvOffsetTop: 0.2,
        inputFocused: false,
        hasVisualViewport: true,
      },
      initial,
    );

    expect(res.keyboardOpen).toBe(false);
    expect(res.pinViewport).toBe(false);
  });

  it("stays full-screen when the visual viewport is shifted or only the height differs", () => {
    const initial = createInitialViewportState(844, 390, 844, 390);

    const shifted = computeViewportLayout(
      {
        innerHeight: 844,
        innerWidth: 390,
        vvHeight: 844,
        vvWidth: 390,
        vvOffsetTop: 18,
        inputFocused: false,
        hasVisualViewport: true,
      },
      initial,
    );
    expect(shifted.keyboardOpen).toBe(false);
    expect(shifted.pinViewport).toBe(false);
    expect(shifted.top).toBe(18);
    expect(shifted.height).toBe(844);

    const slightResize = computeViewportLayout(
      {
        innerHeight: 844,
        innerWidth: 390,
        vvHeight: 800,
        vvWidth: 390,
        vvOffsetTop: 0,
        inputFocused: false,
        hasVisualViewport: true,
      },
      initial,
    );
    expect(slightResize.keyboardOpen).toBe(false);
    expect(slightResize.pinViewport).toBe(false);
    expect(slightResize.height).toBe(800);
  });

  it("resets baselineHeight on orientation change so landscape is not mistaken for keyboard", () => {
    const portrait = createInitialViewportState(844, 390, 844, 390);
    const landscape = computeViewportLayout(
      {
        innerHeight: 390,
        innerWidth: 844,
        vvHeight: 390,
        vvWidth: 844,
        vvOffsetTop: 0,
        inputFocused: true,
        hasVisualViewport: true,
      },
      portrait,
    );

    expect(landscape.keyboardOpen).toBe(false);
    expect(landscape.pinViewport).toBe(false);
    expect(landscape.nextState.baselineHeight).toBe(390);
    expect(landscape.nextState.lastWidth).toBe(844);
  });

  it("updates baselineHeight when unfocused viewport shrinks on desktop resize", () => {
    const initial = createInitialViewportState(900, 1200, 900, 1200);
    const resized = computeViewportLayout(
      {
        innerHeight: 650,
        innerWidth: 1200,
        vvHeight: 650,
        vvWidth: 1200,
        vvOffsetTop: 0,
        inputFocused: false,
        hasVisualViewport: true,
      },
      initial,
    );

    expect(resized.keyboardOpen).toBe(false);
    expect(resized.nextState.baselineHeight).toBe(650);
  });

  it("identifies editable elements accurately", () => {
    expect(isEditableElement(null)).toBe(false);
    expect(isEditableElement({ tagName: "TEXTAREA" } as unknown as EventTarget)).toBe(true);
    expect(
      isEditableElement({ tagName: "INPUT", type: "text" } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableElement({ tagName: "INPUT", type: "password" } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableElement({ tagName: "INPUT", type: "checkbox" } as unknown as EventTarget),
    ).toBe(false);
    expect(
      isEditableElement({ tagName: "BUTTON" } as unknown as EventTarget),
    ).toBe(false);
    expect(
      isEditableElement({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget),
    ).toBe(true);
  });

  it("detects short iOS standalone portrait viewport and clears once full height is reached", () => {
    expect(
      isStandaloneViewportShort({
        isStandalone: true,
        keyboardOpen: false,
        screenWidth: 430,
        screenHeight: 932,
        innerWidth: 430,
        innerHeight: 873,
      }),
    ).toBe(true);

    expect(
      isStandaloneViewportShort({
        isStandalone: true,
        keyboardOpen: false,
        screenWidth: 430,
        screenHeight: 932,
        innerWidth: 430,
        innerHeight: 932,
      }),
    ).toBe(false);

    expect(
      isStandaloneViewportShort({
        isStandalone: false,
        keyboardOpen: false,
        screenWidth: 430,
        screenHeight: 932,
        innerWidth: 430,
        innerHeight: 873,
      }),
    ).toBe(false);

    expect(
      isStandaloneViewportShort({
        isStandalone: true,
        keyboardOpen: true,
        screenWidth: 430,
        screenHeight: 932,
        innerWidth: 430,
        innerHeight: 873,
      }),
    ).toBe(false);
  });

  it("dismisses keyboard only on short, stationary taps without text selection", () => {
    expect(
      shouldDismissKeyboardOnTap({
        dx: 2,
        dy: -3,
        durationMs: 120,
        hasSelection: false,
      }),
    ).toBe(true);

    // Vertical scroll gesture should not dismiss.
    expect(
      shouldDismissKeyboardOnTap({
        dx: 0,
        dy: 24,
        durationMs: 150,
        hasSelection: false,
      }),
    ).toBe(false);

    // Horizontal swipe-to-reply should not dismiss.
    expect(
      shouldDismissKeyboardOnTap({
        dx: 30,
        dy: 2,
        durationMs: 140,
        hasSelection: false,
      }),
    ).toBe(false);

    // Long press should not dismiss.
    expect(
      shouldDismissKeyboardOnTap({
        dx: 0,
        dy: 0,
        durationMs: 550,
        hasSelection: false,
      }),
    ).toBe(false);

    // Active text selection should not dismiss.
    expect(
      shouldDismissKeyboardOnTap({
        dx: 0,
        dy: 0,
        durationMs: 100,
        hasSelection: true,
      }),
    ).toBe(false);
  });
});
