import { useEffect, useState, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import { Loading } from "@/components/ui/Loading";
import { ErrorMessage } from "@/components/ui/ErrorMessage";
import {
  createPairingSession,
  getPairingStatus,
  registerPushSubscription,
} from "@/features/pair/pairApi";
import { tryRegisterPush } from "@/features/push/pushClient";
import { markRoomPaired } from "@/lib/pairingStorage";
import { useRoom } from "@/features/room/useRoom";
import layout from "@/styles/page-layout.module.css";
import styles from "./PairHostPage.module.css";

const POLL_INITIAL_MS = 3000;
const POLL_MAX_MS = 15000;

export function PairHostPage() {
  const navigate = useNavigate();
  const { getSessionCredentials, enterRoom } = useRoom();
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [isEnablingPush, setIsEnablingPush] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const pollDelayRef = useRef(POLL_INITIAL_MS);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initStartedRef = useRef(false);

  const initSession = useCallback(async () => {
    const creds = getSessionCredentials();
    if (!creds) {
      navigate("/", { replace: true });
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const result = await createPairingSession(
        {
          roomLocator: creds.roomLocator,
          admissionVerifier: creds.admissionVerifier,
          participantId: creds.participantId,
          deviceToken: creds.deviceToken,
        },
        null,
      );

      setSessionToken(result.sessionToken);

      if (result.complete) {
        await markRoomPaired(creds.roomLocator);
        await enterRoom();
      }
    } catch {
      setError("ペアリングセッションを開始できませんでした。");
    } finally {
      setIsLoading(false);
    }
  }, [getSessionCredentials, navigate, enterRoom]);

  const handleCopyToken = async () => {
    if (!sessionToken) return;
    try {
      await navigator.clipboard.writeText(sessionToken);
      setCopyStatus("コードをコピーしました");
    } catch {
      setCopyStatus("コピーできませんでした。手動で選択してください。");
    }
  };

  const handleEnablePush = async () => {
    const creds = getSessionCredentials();
    if (!creds) return;

    setIsEnablingPush(true);
    setPushStatus(null);
    try {
      const pushSub = await tryRegisterPush();
      if (pushSub) {
        await registerPushSubscription(creds, pushSub);
        setPushStatus("通知を有効にしました");
      } else {
        setPushStatus("通知を許可できませんでした。設定アプリで許可を確認してください。");
      }
    } catch {
      setPushStatus("通知の登録に失敗しました");
    } finally {
      setIsEnablingPush(false);
    }
  };

  useEffect(() => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;
    void initSession();
  }, [initSession]);

  useEffect(() => {
    if (!sessionToken) return;
    const creds = getSessionCredentials();
    if (!creds) return;

    let cancelled = false;
    pollDelayRef.current = POLL_INITIAL_MS;

    const schedulePoll = () => {
      pollTimerRef.current = setTimeout(() => {
        void (async () => {
          if (cancelled) return;
          try {
            const status = await getPairingStatus({
              roomLocator: creds.roomLocator,
              admissionVerifier: creds.admissionVerifier,
              participantId: creds.participantId,
              deviceToken: creds.deviceToken,
            });
            setPollError(null);
            pollDelayRef.current = POLL_INITIAL_MS;
            if (status.complete) {
              await markRoomPaired(creds.roomLocator);
              await enterRoom();
              return;
            }
          } catch {
            setPollError("接続を確認できません。ネットワークを確認してください。");
            pollDelayRef.current = Math.min(pollDelayRef.current * 2, POLL_MAX_MS);
          }
          if (!cancelled) schedulePoll();
        })();
      }, pollDelayRef.current);
    };

    schedulePoll();

    return () => {
      cancelled = true;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, [sessionToken, getSessionCredentials, enterRoom]);

  return (
    <div className={layout.page}>
      <div className={layout.card}>
        <h1 className={layout.title}>端末のペアリング</h1>
        <p className={layout.desc}>
          下のペアリングコードを相手に伝えてください。相手はアプリの「ペアリングコードで参加」から入力します。初回のみ必要です。
        </p>

        {isLoading && <Loading text="準備中..." />}
        {error && <ErrorMessage message={error} />}
        {pollError && !error && <ErrorMessage message={pollError} />}

        {sessionToken && !isLoading && (
          <div className={styles.tokenBlock}>
            <p className={styles.tokenLabel}>ペアリングコード（24時間有効）</p>
            <code className={styles.token}>{sessionToken}</code>
            <Button variant="secondary" fullWidth onClick={() => void handleCopyToken()}>
              コードをコピー
            </Button>
            {copyStatus && <p className={layout.hint}>{copyStatus}</p>}
          </div>
        )}

        <div className={layout.actions}>
          {sessionToken && !isLoading && (
            <>
              <Button fullWidth onClick={() => void enterRoom()}>
                先にトーク画面へ入る
              </Button>
              <Button
                variant="secondary"
                fullWidth
                disabled={isEnablingPush}
                onClick={() => void handleEnablePush()}
              >
                {isEnablingPush ? "登録中..." : "通知を有効にする"}
              </Button>
            </>
          )}
          {pushStatus && <p className={layout.hint}>{pushStatus}</p>}

          <Button variant="secondary" fullWidth onClick={() => navigate("/", { replace: true })}>
            戻る
          </Button>
        </div>
      </div>
    </div>
  );
}
