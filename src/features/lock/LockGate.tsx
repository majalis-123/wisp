import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorMessage } from "@/components/ui/ErrorMessage";
import { FloatingGhosts } from "@/components/ui/FloatingGhosts";
import { MoonIcon, SunIcon } from "@/components/ui/Icons";
import { Input } from "@/components/ui/Input";
import { useTheme } from "@/lib/theme";
import layout from "@/styles/page-layout.module.css";
import { useAppLock } from "./AppLockContext";
import styles from "./LockGate.module.css";

function LockPanel() {
  const {
    configured,
    setupPin,
    unlockWithPin,
    unlockWithBiometric,
    enableBiometric,
    biometricAvailable,
    biometricEnabled,
  } = useAppLock();

  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { resolved: theme, toggleLightDark } = useTheme();

  const themeBtn = (
    <button
      type="button"
      className={layout.themeToggle}
      onClick={toggleLightDark}
      aria-label={theme === "dark" ? "ライトモードに切り替え" : "ダークモードに切り替え"}
      title={theme === "dark" ? "ライトモード" : "ダークモード"}
    >
      {theme === "dark" ? <SunIcon size={17} /> : <MoonIcon size={17} />}
    </button>
  );

  if (!configured) {
    return (
      <div className={styles.overlay}>
        <FloatingGhosts />
        {themeBtn}
        <div className={layout.card}>
          <h1 className={layout.title}>アプリロックを設定</h1>
          <p className={layout.desc}>
            メッセージを見る前に PIN / 生体認証が必要です。アプリを閉じると再ロックされます。
          </p>
          <div className={layout.form}>
            <Input
              id="setup-pin"
              label="PIN（4〜8桁）"
              value={pin}
              onChange={setPin}
              placeholder="••••"
              maxLength={8}
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
            />
            <Input
              id="setup-pin-confirm"
              label="PIN（確認）"
              value={pinConfirm}
              onChange={setPinConfirm}
              placeholder="••••"
              maxLength={8}
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
            />
            {error && <ErrorMessage message={error} />}
            <Button
              fullWidth
              disabled={busy || pin.length < 4}
              onClick={() => {
                void (async () => {
                  setError(null);
                  if (pin !== pinConfirm) {
                    setError("PINが一致しません");
                    return;
                  }
                  setBusy(true);
                  try {
                    await setupPin(pin);
                    if (biometricAvailable) await enableBiometric();
                    setPin("");
                    setPinConfirm("");
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "設定に失敗しました");
                  } finally {
                    setBusy(false);
                  }
                })();
              }}
            >
              ロックを有効にする
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.overlay}>
      <FloatingGhosts />
      {themeBtn}
      <div className={`${layout.card} ${styles.lockCard}`}>
        <h1 className={layout.title}>ロック中</h1>
        <p className={layout.desc}>解除しないとメッセージは表示されません。</p>
        <div className={layout.form}>
          {biometricEnabled && (
            <Button
              fullWidth
              disabled={busy}
              onClick={() => {
                void (async () => {
                  setBusy(true);
                  setError(null);
                  const ok = await unlockWithBiometric();
                  if (!ok) setError("生体認証に失敗しました。PINで解除できます。");
                  setBusy(false);
                })();
              }}
            >
              生体認証で解除
            </Button>
          )}
          <Input
            id="unlock-pin"
            label="PIN"
            value={pin}
            onChange={setPin}
            placeholder="••••"
            maxLength={8}
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
          />
          {error && <ErrorMessage message={error} />}
          <Button
            fullWidth
            disabled={busy || pin.length < 4}
            onClick={() => {
              void (async () => {
                setBusy(true);
                setError(null);
                const res = await unlockWithPin(pin);
                if (!res.ok) {
                  if (res.lockoutSeconds) {
                    setError(
                      `試行回数が多すぎます。${res.lockoutSeconds}秒後にもう一度お試しください`,
                    );
                  } else if (res.remainingAttempts !== undefined) {
                    setError(`PINが違います（残り${res.remainingAttempts}回）`);
                  } else {
                    setError("PINが違います");
                  }
                } else {
                  setPin("");
                }
                setBusy(false);
              })();
            }}
          >
            PINで解除
          </Button>
        </div>
      </div>
    </div>
  );
}

export function LockGate({ children }: { children: React.ReactNode }) {
  const { configured, unlocked } = useAppLock();
  const showLock = !configured || !unlocked;

  return (
    <>
      <div className={showLock ? styles.hiddenApp : undefined} aria-hidden={showLock}>
        {children}
      </div>
      {showLock && <LockPanel />}
    </>
  );
}
