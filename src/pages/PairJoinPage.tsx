import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { ErrorMessage } from "@/components/ui/ErrorMessage";
import { Loading } from "@/components/ui/Loading";
import { validateSecret } from "@/features/crypto/normalizeSecret";
import { deriveKeys } from "@/features/crypto/deriveKeys";
import { deriveDeviceToken } from "@/lib/deviceToken";
import { clearParticipantId, getOrCreateParticipantId } from "@/lib/random";
import {
  joinPairingSession,
  joinReplaceSession,
  registerPushSubscription,
} from "@/features/pair/pairApi";
import { primePushPermission, tryRegisterPush } from "@/features/push/pushClient";
import { markRoomPaired } from "@/lib/pairingStorage";
import { useRoom } from "@/features/room/useRoom";
import { MAX_SECRET_LENGTH } from "@/types/protocol";
import { FloatingGhosts } from "@/components/ui/FloatingGhosts";
import layout from "@/styles/page-layout.module.css";

export function joinFailureMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : "";
  if (msg.includes("Cannot join as host")) {
    return "同じブラウザ（Chromeのシークレット同士も含む）では参加できません。別ブラウザで試してください。";
  }
  if (msg.includes("Rate limited")) {
    return "リクエストが多すぎます。数秒待ってからもう一度参加してください。";
  }
  if (msg.includes("Invalid session token") || msg.includes("Session expired")) {
    return "コードが無効か期限切れです。ホスト側で表示されている最新のコードを使ってください。";
  }
  if (msg.includes("Unauthorized")) {
    return "合言葉がホストと一致しません。";
  }
  if (msg.includes("Use a new device id")) {
    return "付け替えには新しい端末IDが必要です。もう一度お試しください。";
  }
  if (msg.includes("Pair already locked")) {
    return "すでにペアリング済みです。付け替えコードを発行して参加してください。";
  }
  return "参加に失敗しました。合言葉とコードを確認してください。";
}

export function PairJoinPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { setSessionCredentials, enterRoom } = useRoom();

  const join = async (token: string, passphrase: string) => {
    await primePushPermission();
    const keys = await deriveKeys(passphrase);
    let participantId = getOrCreateParticipantId();
    let creds = {
      roomLocator: keys.roomLocator,
      admissionVerifier: keys.admissionVerifier,
      participantId,
      deviceToken: await deriveDeviceToken(keys.roomLocator, participantId),
    };

    let joined = false;
    let joinError: unknown;
    try {
      await joinPairingSession(creds, token, null);
      joined = true;
    } catch (err) {
      joinError = err;
      const joinMsg = err instanceof Error ? err.message : "";
      if (joinMsg.includes("Cannot join as host")) {
        throw new Error(joinFailureMessage(err));
      }

      // Replace must use a fresh device id (cannot reuse the slot being replaced).
      clearParticipantId();
      participantId = getOrCreateParticipantId();
      creds = {
        roomLocator: keys.roomLocator,
        admissionVerifier: keys.admissionVerifier,
        participantId,
        deviceToken: await deriveDeviceToken(keys.roomLocator, participantId),
      };

      try {
        await joinReplaceSession(creds, token, null);
        joined = true;
      } catch (replaceErr) {
        joinError = replaceErr;
      }
    }

    if (!joined) {
      throw new Error(joinFailureMessage(joinError));
    }

    setSessionCredentials({
      ...creds,
      contentEncryptionKey: keys.contentEncryptionKey,
    });

    const pushSub = await tryRegisterPush();
    if (pushSub) {
      await registerPushSubscription(creds, pushSub).catch(() => undefined);
    }

    await markRoomPaired(keys.roomLocator);
    await enterRoom();
  };

  return (
    <JoinView
      initialToken={searchParams.get("token") ?? ""}
      join={join}
      onBack={() => navigate("/", { replace: true })}
    />
  );
}

export function JoinView({
  initialToken = "",
  join,
  onBack,
}: {
  initialToken?: string;
  /** Rejects with the message to show. */
  join: (token: string, passphrase: string) => Promise<void>;
  onBack: () => void;
}) {
  const [pairingToken, setPairingToken] = useState(initialToken);
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = pairingToken.trim();
    if (!token) {
      setError("ペアリングコードを入力してください。");
      return;
    }

    const validationError = validateSecret(passphrase);
    if (validationError) {
      setError(validationError);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      await join(token, passphrase);
      setPassphrase("");
      setPairingToken("");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "参加に失敗しました。合言葉とコードを確認してください。",
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className={layout.page}>
      <FloatingGhosts />
      <div className={layout.card}>
        <h1 className={layout.title}>コードで参加 / 付け替え</h1>
        <p className={layout.desc}>
          初回ペアリング、または機種変更の付け替えコードと、同じ合言葉を入力してください。
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className={layout.form}>
          <Input
            id="join-token"
            label="招待 / 付け替えコード"
            value={pairingToken}
            onChange={setPairingToken}
            placeholder="ホストから受け取ったコード"
          />
          <Input
            id="join-passphrase"
            label="合言葉"
            type="password"
            passwordToggle
            value={passphrase}
            onChange={setPassphrase}
            placeholder="同じ合言葉を入力"
            maxLength={MAX_SECRET_LENGTH}
          />
          {error && <ErrorMessage message={error} />}
          {isLoading ? (
            <Loading text="登録中..." />
          ) : (
            <Button
              type="submit"
              fullWidth
              disabled={!pairingToken.trim() || !passphrase.trim()}
            >
              参加する
            </Button>
          )}
        </form>

        <div className={layout.actions}>
          <Button variant="secondary" fullWidth onClick={onBack}>
            戻る
          </Button>
        </div>
      </div>
    </div>
  );
}
