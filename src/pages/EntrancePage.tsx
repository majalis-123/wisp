import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { ErrorMessage } from "@/components/ui/ErrorMessage";
import { Loading } from "@/components/ui/Loading";
import { validateSecret } from "@/features/crypto/normalizeSecret";
import { deriveKeys } from "@/features/crypto/deriveKeys";
import { deriveDeviceToken } from "@/lib/deviceToken";
import { getOrCreateParticipantId } from "@/lib/random";
import { markRoomPaired } from "@/lib/pairingStorage";
import { createPairingSession, getPairingStatus } from "@/features/pair/pairApi";
import { primePushPermission } from "@/features/push/pushClient";
import { useRoom } from "@/features/room/useRoom";
import { APP_TAGLINE, MAX_SECRET_LENGTH } from "@/types/protocol";
import { BrandMark, MoonIcon, SunIcon, WispWordmark } from "@/components/ui/Icons";
import { FloatingGhosts } from "@/components/ui/FloatingGhosts";
import { useTheme } from "@/lib/theme";
import layout from "@/styles/page-layout.module.css";
import styles from "./EntrancePage.module.css";

export function EntrancePage() {
  const { setSessionCredentials, enterRoom } = useRoom();
  const navigate = useNavigate();

  const open = async (passphrase: string): Promise<string | null> => {
    await primePushPermission();
    const keys = await deriveKeys(passphrase);
    const participantId = getOrCreateParticipantId();
    const creds = {
      roomLocator: keys.roomLocator,
      admissionVerifier: keys.admissionVerifier,
      participantId,
      deviceToken: await deriveDeviceToken(keys.roomLocator, participantId),
    };
    setSessionCredentials({
      ...creds,
      contentEncryptionKey: keys.contentEncryptionKey,
    });

    let serverComplete = false;
    try {
      const status = await getPairingStatus(creds);
      serverComplete = status.complete;
    } catch {
      serverComplete = false;
    }

    if (serverComplete) {
      await markRoomPaired(keys.roomLocator);
      await enterRoom();
      return null;
    }

    try {
      const created = await createPairingSession(creds, null);
      if (created.complete) {
        await markRoomPaired(keys.roomLocator);
      }
      await enterRoom();
      return null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("Host already registered")) {
        return "この合言葉はすでに相手が招待待ちです。「ペアリングコードで参加」からコードを入力してください。";
      }
      if (msg.includes("Daily quota exceeded")) {
        return "新しいルームの作成が上限に達しました。明日以降にもう一度お試しください。";
      }
      throw err;
    }
  };

  return <EntranceView open={open} onJoin={() => navigate("/pair/join")} />;
}

export function EntranceView({
  open,
  onJoin,
}: {
  /** Resolves to the reason the room did not open, or null once it has. */
  open: (passphrase: string) => Promise<string | null>;
  onJoin: () => void;
}) {
  const [passphrase, setPassphrase] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { restoringSession, error, clearError } = useRoom();
  const { resolved: theme, toggleLightDark } = useTheme();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    const validationError = validateSecret(passphrase);
    if (validationError) {
      setLocalError(validationError);
      return;
    }
    setLocalError(null);
    setIsLoading(true);

    try {
      const failure = await open(passphrase);
      if (failure) {
        setLocalError(failure);
        return;
      }
      setPassphrase("");
    } catch {
      setLocalError("接続できませんでした。もう一度お試しください。");
    } finally {
      setIsLoading(false);
    }
  };

  const displayError = localError || error;

  return (
    <div className={layout.page}>
      <FloatingGhosts />
      <button
        type="button"
        className={layout.themeToggle}
        onClick={toggleLightDark}
        aria-label={theme === "dark" ? "ライトモードに切り替え" : "ダークモードに切り替え"}
        title={theme === "dark" ? "ライトモード" : "ダークモード"}
      >
        {theme === "dark" ? <SunIcon size={17} /> : <MoonIcon size={17} />}
      </button>
      <div className={`${layout.card} ${styles.card}`}>
        <header className={styles.header}>
          <div className={styles.logo}>
            <BrandMark size={40} />
          </div>
          <h1 className={styles.title}>
            <WispWordmark height={36} />
          </h1>
          <p className={styles.subtitle}>{APP_TAGLINE}</p>
        </header>

        {restoringSession ? (
          <Loading text="セッションを復元中..." />
        ) : (
          <>
            <form className={layout.form} onSubmit={(e) => void handleSubmit(e)}>
              <Input
                id="passphrase"
                label="合言葉"
                type="password"
                passwordToggle
                value={passphrase}
                onChange={setPassphrase}
                placeholder="合言葉を入力"
                maxLength={MAX_SECRET_LENGTH}
              />
              {displayError && <ErrorMessage message={displayError} />}
              {isLoading ? (
                <Loading text="確認中..." />
              ) : (
                <Button type="submit" fullWidth disabled={!passphrase.trim()}>
                  チャットをひらく
                </Button>
              )}
            </form>

            <div className={layout.actions}>
              <Button
                variant="secondary"
                fullWidth
                disabled={isLoading}
                onClick={onJoin}
              >
                招待コードで参加
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
