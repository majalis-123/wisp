import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  assertPinFormat,
  SAME_AS_APP_PIN,
  clearDummyPin,
  isDummyPinConfigured,
  isLockConfigured,
  setAppPin,
  setDummyPin,
  verifyAppPinDetailed,
  type VerifyPinResult,
} from "./lockStorage";
import {
  DEFAULT_SUPPRESS_TIMEOUT_MS,
  FOCUS_CLEANUP_DELAY_MS,
  evaluateSuppressionOnFocus,
  evaluateSuppressionOnVisible,
} from "./lockSuppression";
import {
  clearWebAuthnCredential,
  hasWebAuthnCredential,
  isWebAuthnAvailable,
  registerWebAuthn,
  verifyWebAuthn,
} from "./webauthn";

export type AppLockContextValue = {
  configured: boolean;
  unlocked: boolean;
  decoyMode: boolean;
  dummyPinConfigured: boolean;
  lock: () => void;
  suppressNextHideLock: (timeoutMs?: number) => void;
  clearHideLockSuppression: () => void;
  setupPin: (pin: string) => Promise<void>;
  changePin: (currentPin: string, nextPin: string) => Promise<{ ok: boolean; message: string }>;
  configureDummyPin: (
    currentPin: string,
    dummyPin: string,
  ) => Promise<{ ok: boolean; message: string }>;
  removeDummyPin: (currentPin: string) => Promise<{ ok: boolean; message: string }>;
  /** Changes nothing and answers the same for every valid new PIN but the current one. */
  changePinInDecoy: (
    which: "app" | "alternate",
    currentPin: string,
    nextPin: string,
  ) => Promise<{ ok: boolean; message: string }>;
  unlockWithPin: (pin: string) => Promise<VerifyPinResult>;
  unlockWithBiometric: () => Promise<boolean>;
  enableBiometric: () => Promise<boolean>;
  disableBiometric: () => void;
  biometricAvailable: boolean;
  biometricEnabled: boolean;
};

export const AppLockContext = createContext<AppLockContextValue | null>(null);

export function AppLockProvider({ children }: { children: ReactNode }) {
  const [configured, setConfigured] = useState(() => isLockConfigured());
  const [unlocked, setUnlocked] = useState(() => !isLockConfigured());
  const [decoyMode, setDecoyMode] = useState(false);
  const [dummyPinConfigured, setDummyPinConfigured] = useState(() => isDummyPinConfigured());
  const [biometricEnabled, setBiometricEnabled] = useState(() => hasWebAuthnCredential());

  const suppressedUntilRef = useRef<number>(0);
  const sawHiddenDuringSuppressionRef = useRef<boolean>(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lock = useCallback(() => {
    if (!isLockConfigured()) return;
    setUnlocked(false);
    setDecoyMode(false);
  }, []);

  const clearFocusCleanupTimer = useCallback(() => {
    if (focusCleanupTimerRef.current !== null) {
      clearTimeout(focusCleanupTimerRef.current);
      focusCleanupTimerRef.current = null;
    }
  }, []);

  const clearHideLockSuppression = useCallback(() => {
    suppressedUntilRef.current = 0;
    sawHiddenDuringSuppressionRef.current = false;
    if (suppressTimerRef.current !== null) {
      clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
    clearFocusCleanupTimer();
  }, [clearFocusCleanupTimer]);

  const suppressNextHideLock = useCallback(
    (timeoutMs = DEFAULT_SUPPRESS_TIMEOUT_MS) => {
      if (suppressTimerRef.current !== null) {
        clearTimeout(suppressTimerRef.current);
      }
      clearFocusCleanupTimer();
      const duration = Math.max(1000, Math.min(timeoutMs, DEFAULT_SUPPRESS_TIMEOUT_MS));
      suppressedUntilRef.current = Date.now() + duration;
      sawHiddenDuringSuppressionRef.current = false;
      suppressTimerRef.current = setTimeout(() => {
        suppressTimerRef.current = null;
        suppressedUntilRef.current = 0;
        const sawHidden = sawHiddenDuringSuppressionRef.current;
        sawHiddenDuringSuppressionRef.current = false;
        // Safety net: if the app is still hidden after the grace window, lock now.
        if (sawHidden || (typeof document !== "undefined" && document.visibilityState === "hidden")) {
          lock();
        }
      }, duration);
    },
    [lock, clearFocusCleanupTimer],
  );

  useEffect(() => {
    const isSuppressed = () => Date.now() < suppressedUntilRef.current;

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        if (isSuppressed()) {
          clearFocusCleanupTimer();
          sawHiddenDuringSuppressionRef.current = true;
          return;
        }
        clearHideLockSuppression();
        lock();
      } else if (document.visibilityState === "visible") {
        const action = evaluateSuppressionOnVisible(
          {
            suppressedUntil: suppressedUntilRef.current,
            sawHiddenDuringSuppression: sawHiddenDuringSuppressionRef.current,
          },
          Date.now(),
        );
        if (action === "lock_and_clear") {
          lock();
          clearHideLockSuppression();
        } else if (action === "clear") {
          clearHideLockSuppression();
        }
      }
    };

    const onPageHide = () => {
      if (isSuppressed()) {
        clearFocusCleanupTimer();
        sawHiddenDuringSuppressionRef.current = true;
        return;
      }
      clearHideLockSuppression();
      lock();
    };

    const onFocus = () => {
      const action = evaluateSuppressionOnFocus(
        {
          suppressedUntil: suppressedUntilRef.current,
          sawHiddenDuringSuppression: sawHiddenDuringSuppressionRef.current,
        },
        Date.now(),
      );
      if (action === "lock_and_clear") {
        lock();
        clearHideLockSuppression();
      } else if (action === "clear") {
        clearHideLockSuppression();
      } else if (action === "schedule_cleanup") {
        clearFocusCleanupTimer();
        focusCleanupTimerRef.current = setTimeout(() => {
          focusCleanupTimerRef.current = null;
          clearHideLockSuppression();
        }, FOCUS_CLEANUP_DELAY_MS);
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("focus", onFocus);
      clearHideLockSuppression();
    };
  }, [lock, clearHideLockSuppression, clearFocusCleanupTimer]);

  const setupPin = useCallback(async (pin: string) => {
    await setAppPin(pin);
    setConfigured(true);
    setUnlocked(true);
    setDecoyMode(false);
  }, []);

  const changePin = useCallback(async (currentPin: string, nextPin: string) => {
    const check = await verifyAppPinDetailed(currentPin);
    if (!check.ok || check.decoy) {
      if (check.lockoutSeconds) {
        return {
          ok: false,
          message: `試行回数が多すぎます。${check.lockoutSeconds}秒後にお試しください`,
        };
      }
      return { ok: false, message: "現在のPINが違います" };
    }
    try {
      await setAppPin(nextPin);
      return { ok: true, message: "PINを変更しました" };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "PINの変更に失敗しました",
      };
    }
  }, []);

  const configureDummyPin = useCallback(async (currentPin: string, dummyPin: string) => {
    const check = await verifyAppPinDetailed(currentPin);
    if (!check.ok || check.decoy) {
      if (check.lockoutSeconds) {
        return {
          ok: false,
          message: `試行回数が多すぎます。${check.lockoutSeconds}秒後にお試しください`,
        };
      }
      return { ok: false, message: "現在のPINが違います" };
    }
    try {
      await setDummyPin(dummyPin);
      setDummyPinConfigured(true);
      return { ok: true, message: "予備のPINを保存しました" };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "予備のPINを保存できませんでした",
      };
    }
  }, []);

  const removeDummyPin = useCallback(async (currentPin: string) => {
    const check = await verifyAppPinDetailed(currentPin);
    if (!check.ok || check.decoy) {
      if (check.lockoutSeconds) {
        return {
          ok: false,
          message: `試行回数が多すぎます。${check.lockoutSeconds}秒後にお試しください`,
        };
      }
      return { ok: false, message: "現在のPINが違います" };
    }
    clearDummyPin();
    setDummyPinConfigured(false);
    return { ok: true, message: "予備のPINを削除しました" };
  }, []);

  const changePinInDecoy = useCallback(async (
    which: "app" | "alternate",
    currentPin: string,
    nextPin: string,
  ) => {
    const check = await verifyAppPinDetailed(currentPin);
    if (!check.ok || !check.decoy) {
      if (check.lockoutSeconds) {
        return {
          ok: false,
          message: `試行回数が多すぎます。${check.lockoutSeconds}秒後にお試しください`,
        };
      }
      return { ok: false, message: "現在のPINが違います" };
    }
    try {
      assertPinFormat(nextPin);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "" };
    }
    // Typing the current PIN again needs no change, so the real answer is safe.
    if (nextPin === currentPin) {
      return which === "app"
        ? { ok: true, message: "PINを変更しました" }
        : { ok: false, message: SAME_AS_APP_PIN };
    }
    // Never compare nextPin with the real PIN and never store it. Either one would
    // let the holder of the alternate PIN test guesses outside the lockout.
    return {
      ok: false,
      message:
        which === "app" ? "PINの変更に失敗しました" : "予備のPINを保存できませんでした",
    };
  }, []);

  const unlockWithPin = useCallback(async (pin: string) => {
    const res = await verifyAppPinDetailed(pin);
    if (res.ok) {
      setDecoyMode(Boolean(res.decoy));
      setUnlocked(true);
    }
    return res;
  }, []);

  const unlockWithBiometric = useCallback(async () => {
    const ok = await verifyWebAuthn();
    if (ok) {
      setDecoyMode(false);
      setUnlocked(true);
    }
    return ok;
  }, []);

  const enableBiometric = useCallback(async () => {
    const ok = await registerWebAuthn();
    if (ok) setBiometricEnabled(true);
    return ok;
  }, []);

  const disableBiometric = useCallback(() => {
    clearWebAuthnCredential();
    setBiometricEnabled(false);
  }, []);

  const value = useMemo(
    () => ({
      configured,
      unlocked,
      decoyMode,
      dummyPinConfigured,
      lock,
      suppressNextHideLock,
      clearHideLockSuppression,
      setupPin,
      changePin,
      configureDummyPin,
      removeDummyPin,
      changePinInDecoy,
      unlockWithPin,
      unlockWithBiometric,
      enableBiometric,
      disableBiometric,
      biometricAvailable: isWebAuthnAvailable(),
      biometricEnabled,
    }),
    [
      configured,
      unlocked,
      decoyMode,
      dummyPinConfigured,
      lock,
      suppressNextHideLock,
      clearHideLockSuppression,
      setupPin,
      changePin,
      configureDummyPin,
      removeDummyPin,
      changePinInDecoy,
      unlockWithPin,
      unlockWithBiometric,
      enableBiometric,
      disableBiometric,
      biometricEnabled,
    ],
  );

  return <AppLockContext.Provider value={value}>{children}</AppLockContext.Provider>;
}

export function useAppLock(): AppLockContextValue {
  const ctx = useContext(AppLockContext);
  if (!ctx) throw new Error("useAppLock must be used within AppLockProvider");
  return ctx;
}
