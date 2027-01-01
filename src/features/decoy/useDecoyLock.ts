import { useMemo } from "react";
import { useAppLock, type AppLockContextValue } from "@/features/lock/AppLockContext";

/**
 * The lock as the decoy page sees it. Every field is spelled out, so a new one
 * does not reach the real lock from behind the alternate PIN by accident.
 */
export function useDecoyLock(): AppLockContextValue {
  const real = useAppLock();
  return useMemo(
    () => ({
      configured: real.configured,
      unlocked: real.unlocked,
      decoyMode: real.decoyMode,
      // Looks like a device on which no alternate PIN was ever set.
      dummyPinConfigured: false,
      lock: real.lock,
      suppressNextHideLock: real.suppressNextHideLock,
      clearHideLockSuppression: real.clearHideLockSuppression,
      setupPin: async () => undefined,
      changePin: (currentPin, nextPin) => real.changePinInDecoy("app", currentPin, nextPin),
      configureDummyPin: (currentPin, dummyPin) =>
        real.changePinInDecoy("alternate", currentPin, dummyPin),
      removeDummyPin: async () => ({ ok: false, message: "現在のPINが違います" }),
      changePinInDecoy: real.changePinInDecoy,
      unlockWithPin: async () => ({ ok: false }),
      unlockWithBiometric: async () => false,
      // Biometrics open the real room, so they can be turned off here but not on.
      enableBiometric: async () => false,
      disableBiometric: real.disableBiometric,
      biometricAvailable: real.biometricAvailable,
      biometricEnabled: real.biometricEnabled,
    }),
    [real],
  );
}
