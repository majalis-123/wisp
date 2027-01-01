import { useEffect, useRef, useState, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { MessageInput } from "@/components/room/MessageInput";
import { DrawingCanvas } from "@/components/canvas/DrawingCanvas";
import { DrawingToolbar } from "@/components/canvas/DrawingToolbar";
import { MessageList } from "@/components/canvas/FloatingMessage";
import { WatchPanel } from "@/components/watch/WatchPanel";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useAppLock } from "@/features/lock/AppLockContext";
import {
  BellIcon,
  BrandMark,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  MessageIcon,
  PenIcon,
  PlayIcon,
  SlidersIcon,
  WispWordmark,
} from "@/components/ui/Icons";
import { useRoom } from "@/features/room/useRoom";
import { getRoomCapabilities } from "@/features/room/messageLifecycle";
import {
  computeViewportLayout,
  createInitialViewportState,
  isEditableElement,
  isStandaloneViewportShort,
  shouldDismissKeyboardOnTap,
} from "@/features/room/viewportLayout";
import { getPushEnvironment } from "@/features/push/pushClient";
import type { PushStatusResult } from "@/features/pair/pairApi";
import { useTheme, type ThemeMode } from "@/lib/theme";
import type { ChatMessage, Stroke } from "@/types/protocol";
import styles from "./RoomPage.module.css";

const FOCUS_IN_SYNC_DELAYS_MS = [60, 180, 350, 550];
const FOCUS_OUT_SYNC_DELAYS_MS = [100, 300];
const ORIENTATION_SYNC_DELAYS_MS = [120, 300];
const LAUNCH_SYNC_DELAYS_MS = [500, 1100];

function detectStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    window.matchMedia?.("(display-mode: fullscreen)").matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** What a tap can press. Disabled buttons never report a click. */
const PRESSABLE = "button:not(:disabled), a[href], label, [role='presentation']";
/** How long a tap may take to turn into a click. */
const CLICK_WAIT_MS = 500;

/** With less height than this, the header and one line of the composer don't both fit. */
const MIN_HEIGHT_WITH_HEADER = 145;

function useViewportSync(shellRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.roomActive = "true";

    const isStandalone = detectStandaloneMode();
    const vv = window.visualViewport;
    let rafId: number | null = null;
    const focusInTimers = new Set<ReturnType<typeof setTimeout>>();
    const focusOutTimers = new Set<ReturnType<typeof setTimeout>>();
    const orientationTimers = new Set<ReturnType<typeof setTimeout>>();
    const launchTimers = new Set<ReturnType<typeof setTimeout>>();

    let trackerState = createInitialViewportState(
      window.innerHeight,
      window.innerWidth,
      vv?.height,
      vv?.width,
    );
    let lastKeyboardOpen: boolean | null = null;
    let lastLow: boolean | null = null;
    let lastStandaloneShort: boolean | null = null;
    let lastPinned: boolean | null = null;
    let lastHeight = -1;
    let lastTop = -1;

    const clearTimerSet = (set: Set<ReturnType<typeof setTimeout>>) => {
      for (const id of set) clearTimeout(id);
      set.clear();
    };

    const apply = () => {
      rafId = null;
      const el = shellRef.current;
      if (!el) return;

      const currentVv = window.visualViewport;
      const inputFocused = isEditableElement(document.activeElement);
      const result = computeViewportLayout(
        {
          innerHeight: window.innerHeight,
          innerWidth: window.innerWidth,
          vvHeight: currentVv?.height ?? window.innerHeight,
          vvWidth: currentVv?.width ?? window.innerWidth,
          vvOffsetTop: currentVv?.offsetTop ?? 0,
          inputFocused,
          hasVisualViewport: Boolean(currentVv),
        },
        trackerState,
      );
      trackerState = result.nextState;

      if (result.keyboardOpen !== lastKeyboardOpen) {
        el.dataset.keyboardOpen = result.keyboardOpen ? "true" : "false";
        lastKeyboardOpen = result.keyboardOpen;
      }

      const low = result.keyboardOpen && result.height < MIN_HEIGHT_WITH_HEADER;
      if (low !== lastLow) {
        el.dataset.low = low ? "true" : "false";
        lastLow = low;
      }

      const standaloneShort = isStandaloneViewportShort({
        isStandalone,
        keyboardOpen: result.keyboardOpen,
        screenWidth: window.screen?.width ?? 0,
        screenHeight: window.screen?.height ?? 0,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      });
      if (standaloneShort !== lastStandaloneShort) {
        el.dataset.standaloneShort = standaloneShort ? "true" : "false";
        lastStandaloneShort = standaloneShort;
      }

      if (!result.pinViewport) {
        if (lastPinned !== false || lastHeight !== -1 || lastTop !== -1) {
          el.style.top = "";
          el.style.height = "";
          el.style.bottom = "";
          lastPinned = false;
          lastHeight = -1;
          lastTop = -1;
        }
        return;
      }

      if (lastPinned !== true) {
        el.style.bottom = "auto";
        lastPinned = true;
      }
      if (result.height !== lastHeight) {
        el.style.height = `${result.height}px`;
        lastHeight = result.height;
      }
      if (result.top !== lastTop) {
        el.style.top = `${result.top}px`;
        lastTop = result.top;
      }
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(apply);
    };

    const scheduleScroll = () => {
      const currentVv = window.visualViewport;
      if (!currentVv) return;
      const inputFocused = isEditableElement(document.activeElement);
      const offsetTop = Math.round(currentVv.offsetTop);
      const heightDiff = Math.abs(window.innerHeight - currentVv.height);
      if (
        !lastPinned &&
        !lastKeyboardOpen &&
        !inputFocused &&
        offsetTop === 0 &&
        heightDiff <= 2
      ) {
        return;
      }
      scheduleSync();
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (!isEditableElement(e.target) && !isEditableElement(document.activeElement)) {
        return;
      }
      clearTimerSet(focusOutTimers);
      clearTimerSet(focusInTimers);
      scheduleSync();
      for (const delay of FOCUS_IN_SYNC_DELAYS_MS) {
        const timerId = setTimeout(() => {
          focusInTimers.delete(timerId);
          apply();
        }, delay);
        focusInTimers.add(timerId);
      }
    };

    const handleFocusOut = () => {
      clearTimerSet(focusInTimers);
      clearTimerSet(focusOutTimers);
      scheduleSync();
      for (const delay of FOCUS_OUT_SYNC_DELAYS_MS) {
        const timerId = setTimeout(() => {
          focusOutTimers.delete(timerId);
          apply();
          const currentVv = window.visualViewport;
          const stillUnfocused = !isEditableElement(document.activeElement);
          if (
            stillUnfocused &&
            !lastKeyboardOpen &&
            (window.scrollY !== 0 || (currentVv && Math.round(currentVv.offsetTop) > 0))
          ) {
            window.scrollTo(0, 0);
            scheduleSync();
          }
        }, delay);
        focusOutTimers.add(timerId);
      }
    };

    const handleOrientationChange = () => {
      clearTimerSet(orientationTimers);
      scheduleSync();
      for (const delay of ORIENTATION_SYNC_DELAYS_MS) {
        const timerId = setTimeout(() => {
          orientationTimers.delete(timerId);
          apply();
        }, delay);
        orientationTimers.add(timerId);
      }
    };

    const resolveTargetElement = (target: EventTarget | null): Element | null => {
      if (target instanceof Element) return target;
      if (target instanceof Node) return target.parentElement;
      return null;
    };

    const shouldKeepKeyboardForTarget = (target: EventTarget | null): boolean => {
      const targetEl = resolveTargetElement(target);
      if (!targetEl) return false;
      return isEditableElement(targetEl) || Boolean(targetEl.closest("[data-keep-keyboard='true']"));
    };

    let pendingTap: {
      pointerId: number;
      x: number;
      y: number;
      time: number;
    } | null = null;

    let dismissTimer: ReturnType<typeof setTimeout> | null = null;

    const cancelDismiss = () => {
      if (dismissTimer !== null) clearTimeout(dismissTimer);
      dismissTimer = null;
    };

    const dismissKeyboard = () => {
      cancelDismiss();
      const active = document.activeElement;
      if (active instanceof HTMLElement && isEditableElement(active)) active.blur();
    };

    const handleClick = () => {
      if (dismissTimer !== null) dismissKeyboard();
    };

    const handlePointerDown = (e: PointerEvent) => {
      cancelDismiss();
      if (!e.isPrimary) {
        pendingTap = null;
        return;
      }
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!isEditableElement(document.activeElement)) {
        pendingTap = null;
        return;
      }
      if (shouldKeepKeyboardForTarget(e.target)) {
        pendingTap = null;
        return;
      }
      pendingTap = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        time: performance.now(),
      };
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!pendingTap || e.pointerId !== pendingTap.pointerId) return;
      const tap = pendingTap;
      pendingTap = null;

      const active = document.activeElement;
      if (!isEditableElement(active)) return;
      if (shouldKeepKeyboardForTarget(e.target)) return;

      const sel = window.getSelection?.();
      const selectionText = sel?.toString() ?? "";
      const selectionInsideComposer =
        Boolean(sel?.anchorNode) &&
        ((active instanceof Node && active.contains(sel!.anchorNode)) ||
          shouldKeepKeyboardForTarget(sel!.anchorNode));
      const hasSelection = selectionText.length > 0 && !selectionInsideComposer;

      const shouldDismiss = shouldDismissKeyboardOnTap({
        dx: e.clientX - tap.x,
        dy: e.clientY - tap.y,
        durationMs: performance.now() - tap.time,
        hasSelection,
      });
      if (!shouldDismiss) return;
      // Closing the keyboard moves the page. iPhones then drop the click that was
      // about to follow, so a pressed button gets its click first.
      if (resolveTargetElement(e.target)?.closest(PRESSABLE)) {
        dismissTimer = setTimeout(dismissKeyboard, CLICK_WAIT_MS);
      } else {
        dismissKeyboard();
      }
    };

    const handlePointerCancel = (e: PointerEvent) => {
      if (pendingTap && e.pointerId === pendingTap.pointerId) {
        pendingTap = null;
      }
    };

    apply();
    if (isStandalone) {
      for (const delay of LAUNCH_SYNC_DELAYS_MS) {
        const timerId = setTimeout(() => {
          launchTimers.delete(timerId);
          apply();
        }, delay);
        launchTimers.add(timerId);
      }
    }
    const shellEl = shellRef.current;
    shellEl?.addEventListener("pointerdown", handlePointerDown, { passive: true });
    shellEl?.addEventListener("pointerup", handlePointerUp, { passive: true });
    shellEl?.addEventListener("pointercancel", handlePointerCancel, { passive: true });
    document.addEventListener("click", handleClick, true);
    vv?.addEventListener("resize", scheduleSync);
    vv?.addEventListener("scroll", scheduleScroll);
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("orientationchange", handleOrientationChange);
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleFocusOut);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      clearTimerSet(focusInTimers);
      clearTimerSet(focusOutTimers);
      clearTimerSet(orientationTimers);
      clearTimerSet(launchTimers);
      shellEl?.removeEventListener("pointerdown", handlePointerDown);
      shellEl?.removeEventListener("pointerup", handlePointerUp);
      shellEl?.removeEventListener("pointercancel", handlePointerCancel);
      document.removeEventListener("click", handleClick, true);
      cancelDismiss();
      vv?.removeEventListener("resize", scheduleSync);
      vv?.removeEventListener("scroll", scheduleScroll);
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("orientationchange", handleOrientationChange);
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleFocusOut);
      delete html.dataset.roomActive;
    };
  }, [shellRef]);
}

/** True while the embedded video covers the whole screen, chat included. */
function useFullscreen(): boolean {
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  return fullscreen;
}

export function RoomPage() {
  const navigate = useNavigate();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const messageTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  useViewportSync(shellRef);
  const { mode: themeMode, setTheme } = useTheme();
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [pickingPhoto, setPickingPhoto] = useState(false);
  const fullscreen = useFullscreen();
  const [toast, setToast] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [replaceCode, setReplaceCode] = useState<string | null>(null);
  const [replaceStatus, setReplaceStatus] = useState<string | null>(null);
  const [replaceBusy, setReplaceBusy] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [replaceCopied, setReplaceCopied] = useState(false);
  const [knockBusy, setKnockBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushStatusResult | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [pinFormOpen, setPinFormOpen] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [nextPin, setNextPin] = useState("");
  const [nextPinConfirm, setNextPinConfirm] = useState("");
  const [lockMessage, setLockMessage] = useState<string | null>(null);
  const [lockBusy, setLockBusy] = useState(false);
  const hiddenLockTapsRef = useRef(0);
  const [dummyFormOpen, setDummyFormOpen] = useState(false);
  const [dummyPin, setDummyPin] = useState("");
  const [dummyPinConfirm, setDummyPinConfirm] = useState("");

  const {
    unlocked,
    biometricAvailable,
    biometricEnabled,
    enableBiometric,
    disableBiometric,
    changePin,
    configureDummyPin,
    removeDummyPin,
    dummyPinConfigured,
  } = useAppLock();

  const {
    connectionState,
    restoringSession,
    error: roomError,
    clearError,
    messages,
    replyTarget,
    setReplyTarget,
    clearReplyTarget,
    strokes,
    liveStrokes,
    canvasPhoto,
    canvasPhotoBusy,
    watchPlayback,
    watchOpen,
    watchInvite,
    setWatchOpen,
    joinWatch,
    penColor,
    penWidth,
    setPenColor,
    setPenWidth,
    setChatVisible,
    setVisiblePeerMessages,
    sendMessage,
    addLocalStroke,
    sendStroke,
    sendStrokePreview,
    undoLastStroke,
    setCanvasPhoto,
    clearCanvasPhoto,
    openWatch,
    controlWatch,
    closeWatch,
    leaveRoom,
    knockPeer,
    getPushStatus,
    enablePush,
    disablePush,
    sendTestPush,
    sessionId,
    inviteCode,
    issueReplaceCode,
  } = useRoom();

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2800);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!unlocked) {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setToast(null);
      setSettingsOpen(false);
      setReplaceCode(null);
      setReplaceStatus(null);
      setReplaceCopied(false);
      setInviteCopied(false);
      setPinFormOpen(false);
      setCurrentPin("");
      setNextPin("");
      setNextPinConfirm("");
      setPushMessage(null);
      setLockMessage(null);
    }
  }, [unlocked]);

  // Messages count as read (and are deleted from the server) only while nothing
  // covers the chat. MessageList then reports the ones that are on screen.
  const chatVisible = !canvasOpen && !settingsOpen && !fullscreen;
  useEffect(() => {
    setChatVisible(chatVisible);
    return () => setChatVisible(true);
  }, [chatVisible, setChatVisible]);

  useEffect(() => {
    if (watchOpen) setCanvasOpen(false);
  }, [watchOpen]);

  useEffect(() => {
    if (roomError && connectionState !== "idle" && connectionState !== "closed") {
      showToast(roomError);
      clearError();
    }
  }, [roomError, connectionState, clearError]);

  useEffect(() => {
    if (connectionState === "idle" && !restoringSession) {
      navigate("/", { replace: true });
    } else if (connectionState === "closed") {
      navigate("/closed", { replace: true });
    }
  }, [connectionState, restoringSession, navigate]);

  const handleStrokeComplete = async (stroke: Stroke) => {
    addLocalStroke(stroke);
    await sendStroke(stroke);
  };

  const refreshPushStatus = async () => {
    try {
      const status = await getPushStatus();
      setPushStatus(status);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!settingsOpen) return;
    setPushMessage(null);
    setLockMessage(null);
    setPinFormOpen(false);
    setCurrentPin("");
    setNextPin("");
    setNextPinConfirm("");
    void refreshPushStatus();
  }, [settingsOpen]);

  const handleToggleBiometric = async () => {
    setLockBusy(true);
    setLockMessage(null);
    try {
      if (biometricEnabled) {
        disableBiometric();
        setLockMessage("生体認証をオフにしました");
      } else {
        const ok = await enableBiometric();
        setLockMessage(
          ok
            ? "生体認証を有効にしました"
            : "生体認証を登録できませんでした（端末のFace ID / Touch ID設定をご確認ください）",
        );
      }
    } finally {
      setLockBusy(false);
    }
  };

  const handleChangePin = async () => {
    setLockMessage(null);
    if (nextPin !== nextPinConfirm) {
      setLockMessage("新しいPINが一致しません");
      return;
    }
    setLockBusy(true);
    try {
      const res = await changePin(currentPin, nextPin);
      setLockMessage(res.message);
      if (res.ok) {
        setCurrentPin("");
        setNextPin("");
        setNextPinConfirm("");
        setPinFormOpen(false);
      }
    } finally {
      setLockBusy(false);
    }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushMessage(null);
    try {
      const res = await enablePush();
      setPushMessage(res.message);
      await refreshPushStatus();
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushMessage(null);
    try {
      const res = await disablePush();
      setPushMessage(res.message);
      await refreshPushStatus();
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    setPushBusy(true);
    setPushMessage(null);
    try {
      const res = await sendTestPush();
      setPushMessage(res.message);
      await refreshPushStatus();
    } finally {
      setPushBusy(false);
    }
  };

  const handleKnock = async () => {
    if (knockBusy) return;
    setKnockBusy(true);
    try {
      const result = await knockPeer();
      if (result.sent > 0) {
        showToast("相手にノックを送りました");
      } else if (result.reason === "no_peer") {
        showToast("まだ相手が参加していません");
      } else if (result.reason === "peer_unsubscribed") {
        showToast("相手の通知が未登録です（設定から有効にできます）");
      } else {
        showToast("通知を送信できませんでした（相手側で再登録をお試しください）");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("Knock cooldown")) {
        showToast("少し時間を空けてから押してください");
      } else if (msg.includes("Device not paired")) {
        showToast("端末が未登録です");
      } else {
        showToast("通知を送信できませんでした");
      }
    } finally {
      setKnockBusy(false);
    }
  };

  const handleIssueReplace = async (target: "self" | "peer") => {
    setReplaceBusy(true);
    setReplaceStatus(null);
    setReplaceCopied(false);
    try {
      const code = await issueReplaceCode(target);
      setReplaceCode(code);
      setReplaceStatus(
        target === "self"
          ? "新しい端末でこのコードと合言葉を入力（24時間有効）"
          : "相手の新しい端末でこのコードと合言葉を入力（24時間有効）",
      );
    } catch {
      setReplaceStatus("付け替えコードを発行できませんでした");
      setReplaceCode(null);
    } finally {
      setReplaceBusy(false);
    }
  };

  const handleCopyReplace = async () => {
    if (!replaceCode) return;
    try {
      await navigator.clipboard.writeText(replaceCode);
      setReplaceCopied(true);
      setTimeout(() => setReplaceCopied(false), 2000);
    } catch {
      setReplaceStatus("手動で選択してコピーしてください");
    }
  };

  const handleCopyInvite = async () => {
    if (!inviteCode) return;
    try {
      await navigator.clipboard.writeText(inviteCode);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 2000);
    } catch {
      showToast("コピーに失敗しました");
    }
  };

  const { isOnline, canChat, canvasDisabled, canKnock } =
    getRoomCapabilities(connectionState, knockBusy);

  const handleReplyToMessage = (msg: ChatMessage) => {
    setReplyTarget(msg);
    messageTextareaRef.current?.focus();
  };

  const sharedVideo = watchInvite ? null : watchPlayback;
  const watching = watchOpen && sharedVideo !== null;
  const watchLabel = watching
    ? "動画をしまう"
    : watchOpen
      ? "いっしょに見るを閉じる"
      : "いっしょに見る";

  return (
    <div ref={shellRef} className={styles.shell}>
      <div className={`${styles.layout} ${watching ? styles.layoutWatching : ""}`}>
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <span
              className={styles.brandBadge}
              role="status"
              aria-live="polite"
              aria-label={isOnline ? "相手はオンライン" : "相手はオフライン"}
            >
              <BrandMark size={23} />
              <span
                className={`${styles.presenceDot} ${isOnline ? styles.presenceDotOn : ""}`}
                aria-hidden="true"
              />
            </span>
            <WispWordmark height={26} />
          </div>

          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => void handleKnock()}
              disabled={!canKnock}
              aria-label="相手に通知を送る"
              title="相手に通知を送る"
            >
              <BellIcon size={19} />
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${watchOpen ? styles.iconBtnActive : ""}`}
              onClick={() => {
                setCanvasOpen(false);
                if (watchOpen) {
                  setWatchOpen(false);
                  return;
                }
                if (watchInvite) {
                  joinWatch();
                  return;
                }
                setWatchOpen(true);
              }}
              aria-label={watchLabel}
              title={watchLabel}
            >
              <PlayIcon size={18} />
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${canvasOpen ? styles.iconBtnActive : ""}`}
              onClick={() => {
                setWatchOpen(false);
                setCanvasOpen((v) => !v);
              }}
              aria-label={canvasOpen ? "チャットに戻る" : "キャンバスを開く"}
              title={canvasOpen ? "チャットに戻る" : "キャンバス"}
            >
              {canvasOpen ? <MessageIcon size={19} /> : <PenIcon size={18} />}
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${settingsOpen ? styles.iconBtnActive : ""}`}
              onClick={() => setSettingsOpen(true)}
              aria-label="設定"
              title="設定"
            >
              <SlidersIcon size={18} />
            </button>
          </div>
        </header>

        {toast && (
          <div className={styles.toastWrap} role="status" aria-live="polite">
            <div className={styles.toast}>{toast}</div>
          </div>
        )}

        <main className={styles.main}>
          {watchInvite && (
            <div className={styles.inviteBanner} role="region" aria-label="同時視聴の招待">
              <div className={styles.inviteBannerHeader}>
                <span className={styles.inviteBannerTitle}>相手がいっしょに見るを始めました</span>
                <button
                  type="button"
                  className={styles.inviteCopyBtn}
                  onClick={() => {
                    setCanvasOpen(false);
                    joinWatch();
                  }}
                >
                  参加する
                </button>
              </div>
              <p className={styles.inviteBannerHint}>
                参加すると、この端末が YouTube に接続して同じ動画を再生します。
              </p>
            </div>
          )}

          {inviteCode && (
            <div className={styles.inviteBanner} role="region" aria-label="招待コード">
              <div className={styles.inviteBannerHeader}>
                <span className={styles.inviteBannerTitle}>相手を招待（24時間有効）</span>
                <button
                  type="button"
                  className={styles.inviteCopyBtn}
                  onClick={() => void handleCopyInvite()}
                >
                  {inviteCopied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                  <span>{inviteCopied ? "コピー済み" : "コピー"}</span>
                </button>
              </div>
              <code className={styles.inviteBannerCode}>{inviteCode}</code>
              <p className={styles.inviteBannerHint}>
                相手は「ペアリングコードで参加」から入力します。先にメッセージも送れます。
              </p>
            </div>
          )}

          {canvasOpen ? (
            <div className={styles.canvasPanel}>
              <DrawingToolbar
                color={penColor}
                width={penWidth}
                hasPhoto={Boolean(canvasPhoto)}
                photoBusy={canvasPhotoBusy}
                disabled={canvasDisabled}
                onColorChange={setPenColor}
                onWidthChange={setPenWidth}
                onUndo={() => void undoLastStroke()}
                onPickPhoto={(file) => void setCanvasPhoto(file)}
                onClearPhoto={() => void clearCanvasPhoto()}
              />
              <DrawingCanvas
                strokes={strokes}
                liveStrokes={liveStrokes}
                color={penColor}
                width={penWidth}
                sessionId={sessionId}
                disabled={canvasDisabled}
                backgroundUrl={canvasPhoto?.status === "ready" ? canvasPhoto.objectUrl : null}
                photoSize={
                  canvasPhoto
                    ? { width: canvasPhoto.width, height: canvasPhoto.height }
                    : null
                }
                photoPending={Boolean(canvasPhoto && canvasPhoto.status !== "ready")}
                onStrokePreview={(s) => void sendStrokePreview(s)}
                onStrokeComplete={(s) => void handleStrokeComplete(s)}
              />
            </div>
          ) : (
            <div className={`${styles.room} ${watching ? styles.roomWatching : ""}`}>
              {watchOpen && (
                <div className={styles.watch}>
                  <WatchPanel
                    playback={sharedVideo}
                    disabled={!isOnline}
                    onOpen={(videoId) => void openWatch(videoId)}
                    onControl={(next) => void controlWatch(next)}
                    onClose={() => {
                      // Without a shared video there is only the link form to
                      // close. Ending the session here would stop a video the
                      // peer has just started.
                      if (sharedVideo) void closeWatch();
                      else setWatchOpen(false);
                    }}
                  />
                </div>
              )}
              <div className={styles.chat}>
                <div className={styles.messages}>
                  <MessageList
                    messages={messages}
                    onReply={canChat ? handleReplyToMessage : undefined}
                    onVisiblePeerMessages={
                      chatVisible && !pickingPhoto ? setVisiblePeerMessages : undefined
                    }
                  />
                </div>
                <MessageInput
                  onSend={sendMessage}
                  replyTarget={replyTarget}
                  onCancelReply={clearReplyTarget}
                  onPickingPhotoChange={setPickingPhoto}
                  textareaRef={messageTextareaRef}
                  disabled={!canChat}
                />
              </div>
            </div>
          )}
        </main>

        {settingsOpen && (
          <div
            className={styles.sheetBackdrop}
            role="presentation"
            onClick={() => setSettingsOpen(false)}
          >
            <div
              className={styles.sheet}
              role="dialog"
              aria-modal="true"
              aria-label="設定"
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.sheetHeader}>
                <h2 className={styles.sheetTitle}>設定</h2>
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => setSettingsOpen(false)}
                  aria-label="閉じる"
                >
                  <CloseIcon size={18} />
                </button>
              </div>
              <div className={styles.sheetSection}>
                <p className={styles.sheetLabel}>通知設定</p>
                {(() => {
                  const env = getPushEnvironment();
                  const selfOn = pushStatus?.selfRegistered ?? false;
                  const peerJoined = pushStatus?.peerJoined ?? false;
                  const peerOn = pushStatus?.peerRegistered ?? false;
                  return (
                    <>
                      <div className={styles.pushStatusRow}>
                        <span className={`${styles.pushBadge} ${selfOn ? styles.pushBadgeOn : ""}`}>
                          自分：{selfOn ? "通知ON" : "未登録"}
                        </span>
                        <span className={`${styles.pushBadge} ${peerOn ? styles.pushBadgeOn : ""}`}>
                          相手：{!peerJoined ? "未参加" : peerOn ? "通知ON" : "未登録"}
                        </span>
                      </div>
                      <p className={styles.sheetDesc}>
                        ベルを押すと相手に「ノックが届きました」、メッセージ送信時は「メッセージが届きました」とだけ通知されます（本文は表示されません）。
                      </p>
                      {env.isIosBrowser && (
                        <p className={styles.sheetHint}>
                          iPhone は共有メニュー →「ホーム画面に追加」から開くと通知を受け取れます。
                        </p>
                      )}
                      {env.permission === "denied" && (
                        <p className={styles.sheetHint}>
                          ブラウザまたは端末の設定で通知がブロックされています。設定アプリから wisp の通知を許可してください。
                        </p>
                      )}
                      <div className={styles.sheetActions}>
                        {!selfOn ? (
                          <Button
                            fullWidth
                            disabled={pushBusy}
                            onClick={() => void handleEnablePush()}
                          >
                            {pushBusy ? "登録中..." : "この端末の通知を有効にする"}
                          </Button>
                        ) : (
                          <>
                            <Button
                              variant="secondary"
                              fullWidth
                              disabled={pushBusy}
                              onClick={() => void handleTestPush()}
                            >
                              {pushBusy ? "送信中..." : "自分にテスト通知を送る"}
                            </Button>
                            <div className={styles.sheetActionRow}>
                              <Button
                                variant="secondary"
                                fullWidth
                                disabled={pushBusy}
                                onClick={() => void handleEnablePush()}
                              >
                                再登録
                              </Button>
                              <Button
                                variant="secondary"
                                fullWidth
                                disabled={pushBusy}
                                onClick={() => void handleDisablePush()}
                              >
                                通知オフ
                              </Button>
                            </div>
                          </>
                        )}
                      </div>
                      {pushMessage && <p className={styles.sheetHint}>{pushMessage}</p>}
                    </>
                  );
                })()}
              </div>

              <div className={styles.sheetDivider} />

              <div className={styles.sheetSection}>
                <p className={styles.sheetLabel}>外観テーマ</p>
                <div className={styles.themeSegment} role="radiogroup" aria-label="外観テーマ">
                  {(
                    [
                      { value: "system", label: "自動" },
                      { value: "light", label: "ライト" },
                      { value: "dark", label: "ダーク" },
                    ] as { value: ThemeMode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={themeMode === opt.value}
                      className={`${styles.themeSegBtn} ${themeMode === opt.value ? styles.themeSegBtnActive : ""}`}
                      onClick={() => setTheme(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.sheetDivider} />

              <div className={styles.sheetSection}>
                <p
                  className={styles.sheetLabel}
                  onClick={() => {
                    hiddenLockTapsRef.current += 1;
                    if (hiddenLockTapsRef.current >= 7) {
                      hiddenLockTapsRef.current = 0;
                      setDummyFormOpen(true);
                    }
                  }}
                >
                  セキュリティロック
                </p>
                <div className={styles.sheetActions}>
                  {biometricAvailable && (
                    <Button
                      variant="secondary"
                      fullWidth
                      disabled={lockBusy}
                      onClick={() => void handleToggleBiometric()}
                    >
                      {biometricEnabled
                        ? "生体認証（Face ID / Touch ID）をオフにする"
                        : "生体認証（Face ID / Touch ID）を有効にする"}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    fullWidth
                    disabled={lockBusy}
                    onClick={() => {
                      setPinFormOpen((v) => !v);
                      setLockMessage(null);
                    }}
                  >
                    {pinFormOpen ? "PIN変更を閉じる" : "PINを変更する"}
                  </Button>
                </div>
                {pinFormOpen && (
                  <div className={styles.sheetActions}>
                    <Input
                      id="change-current-pin"
                      label="現在のPIN"
                      value={currentPin}
                      onChange={setCurrentPin}
                      placeholder="••••"
                      maxLength={8}
                      type="password"
                      inputMode="numeric"
                      autoComplete="current-password"
                    />
                    <Input
                      id="change-next-pin"
                      label="新しいPIN（4〜8桁）"
                      value={nextPin}
                      onChange={setNextPin}
                      placeholder="••••"
                      maxLength={8}
                      type="password"
                      inputMode="numeric"
                      autoComplete="new-password"
                    />
                    <Input
                      id="change-next-pin-confirm"
                      label="新しいPIN（確認）"
                      value={nextPinConfirm}
                      onChange={setNextPinConfirm}
                      placeholder="••••"
                      maxLength={8}
                      type="password"
                      inputMode="numeric"
                      autoComplete="new-password"
                    />
                    <Button
                      fullWidth
                      disabled={lockBusy || currentPin.length < 4 || nextPin.length < 4}
                      onClick={() => void handleChangePin()}
                    >
                      {lockBusy ? "変更中..." : "PINを更新する"}
                    </Button>
                  </div>
                )}
                {dummyFormOpen && (
                  <div className={styles.sheetActions}>
                    <Input
                      id="dummy-current-pin"
                      label="現在のPIN"
                      value={currentPin}
                      onChange={setCurrentPin}
                      placeholder="••••"
                      maxLength={8}
                      type="password"
                      inputMode="numeric"
                      autoComplete="current-password"
                    />
                    <Input
                      id="dummy-next-pin"
                      label="予備のPIN（4〜8桁）"
                      value={dummyPin}
                      onChange={setDummyPin}
                      placeholder="••••"
                      maxLength={8}
                      type="password"
                      inputMode="numeric"
                      autoComplete="new-password"
                    />
                    <Input
                      id="dummy-next-pin-confirm"
                      label="予備のPIN（確認）"
                      value={dummyPinConfirm}
                      onChange={setDummyPinConfirm}
                      placeholder="••••"
                      maxLength={8}
                      type="password"
                      inputMode="numeric"
                      autoComplete="new-password"
                    />
                    <Button
                      fullWidth
                      disabled={lockBusy || currentPin.length < 4 || dummyPin.length < 4}
                      onClick={() => {
                        void (async () => {
                          setLockMessage(null);
                          if (dummyPin !== dummyPinConfirm) {
                            setLockMessage("予備のPINが一致しません");
                            return;
                          }
                          setLockBusy(true);
                          try {
                            const res = await configureDummyPin(currentPin, dummyPin);
                            setLockMessage(res.message);
                            if (res.ok) {
                              setDummyPin("");
                              setDummyPinConfirm("");
                              setCurrentPin("");
                              setDummyFormOpen(false);
                            }
                          } finally {
                            setLockBusy(false);
                          }
                        })();
                      }}
                    >
                      予備のPINを保存する
                    </Button>
                    {dummyPinConfigured && (
                      <Button
                        variant="secondary"
                        fullWidth
                        disabled={lockBusy || currentPin.length < 4}
                        onClick={() => {
                          void (async () => {
                            setLockBusy(true);
                            try {
                              const res = await removeDummyPin(currentPin);
                              setLockMessage(res.message);
                              if (res.ok) {
                                setCurrentPin("");
                                setDummyFormOpen(false);
                              }
                            } finally {
                              setLockBusy(false);
                            }
                          })();
                        }}
                      >
                        予備のPINを削除する
                      </Button>
                    )}
                  </div>
                )}
                {lockMessage && <p className={styles.sheetHint}>{lockMessage}</p>}
              </div>

              <div className={styles.sheetDivider} />

              <div className={styles.sheetSection}>
                <p className={styles.sheetLabel}>端末の付け替え</p>
                <p className={styles.sheetDesc}>
                  機種変更などで別の端末へ引き継ぐときにコードを発行します。
                </p>
                <div className={styles.sheetActions}>
                  <Button
                    variant="secondary"
                    fullWidth
                    disabled={replaceBusy}
                    onClick={() => void handleIssueReplace("self")}
                  >
                    自分の端末を付け替え
                  </Button>
                  <Button
                    variant="secondary"
                    fullWidth
                    disabled={replaceBusy}
                    onClick={() => void handleIssueReplace("peer")}
                  >
                    相手の端末を付け替え
                  </Button>
                </div>
                {replaceCode && (
                  <div className={styles.replaceResult}>
                    <code className={styles.replaceCode}>{replaceCode}</code>
                    <Button
                      variant="secondary"
                      fullWidth
                      onClick={() => void handleCopyReplace()}
                    >
                      {replaceCopied ? "コピーしました" : "コードをコピー"}
                    </Button>
                  </div>
                )}
                {replaceStatus && <p className={styles.sheetHint}>{replaceStatus}</p>}
              </div>

              <div className={styles.sheetDivider} />

              <Button
                variant="danger"
                fullWidth
                onClick={() => {
                  setSettingsOpen(false);
                  leaveRoom();
                }}
              >
                チャットから出る
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
