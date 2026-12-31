import { useMemo, useRef, useState } from "react";
import { MessageInput } from "@/components/room/MessageInput";
import { DrawingCanvas } from "@/components/canvas/DrawingCanvas";
import { DrawingToolbar } from "@/components/canvas/DrawingToolbar";
import { MessageList } from "@/components/canvas/FloatingMessage";
import { WatchPanel } from "@/components/watch/WatchPanel";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  BellIcon,
  BrandMark,
  CloseIcon,
  MessageIcon,
  PenIcon,
  PlayIcon,
  SlidersIcon,
  WispWordmark,
} from "@/components/ui/Icons";
import { useAppLock } from "@/features/lock/AppLockContext";
import { generateId } from "@/lib/random";
import { useTheme, type ThemeMode } from "@/lib/theme";
import {
  ALLOWED_COLORS,
  PEN_WIDTHS,
  type AllowedColor,
  type ChatMessage,
  type Stroke,
} from "@/types/protocol";
import styles from "./RoomPage.module.css";

export function DecoyRoomPage() {
  const { changePinInDecoy } = useAppLock();
  const { mode: themeMode, setTheme } = useTheme();
  const messageTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [ownStrokeIds, setOwnStrokeIds] = useState<string[]>([]);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [watchOpen, setWatchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [leftRoom, setLeftRoom] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [penColor, setPenColor] = useState<AllowedColor>(ALLOWED_COLORS[0]);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[1]);
  const [pinFormOpen, setPinFormOpen] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [nextPin, setNextPin] = useState("");
  const [nextPinConfirm, setNextPinConfirm] = useState("");
  const [lockMessage, setLockMessage] = useState<string | null>(null);
  const sessionId = useMemo(() => "decoy-local", []);

  const showToast = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(null), 2200);
  };

  const sendMessage = async (
    text: string,
    options?: { photoFile?: File | null },
  ): Promise<boolean> => {
    const trimmed = text.trim();
    const photoFile = options?.photoFile ?? null;
    if (!trimmed && !photoFile) return false;
    const objectUrl = photoFile ? URL.createObjectURL(photoFile) : undefined;
    const next: ChatMessage = {
      id: generateId(),
      text: trimmed,
      isOwn: true,
      sentAt: Date.now(),
      ...(objectUrl
        ? {
            photo: {
              id: generateId(),
              mime: photoFile?.type || "image/jpeg",
              width: 1,
              height: 1,
              size: photoFile?.size ?? 0,
              status: "ready" as const,
              objectUrl,
            },
          }
        : {}),
      ...(replyTarget
        ? {
            replyTo: {
              messageId: replyTarget.id,
              excerpt: replyTarget.text.slice(0, 80),
              authorIsOwn: replyTarget.isOwn,
            },
          }
        : {}),
    };
    setMessages((prev) => [...prev, next]);
    setReplyTarget(null);
    return true;
  };

  const handleChangePin = async () => {
    setLockMessage(null);
    if (nextPin !== nextPinConfirm) {
      setLockMessage("新しいPINが一致しません");
      return;
    }
    const res = await changePinInDecoy(currentPin, nextPin);
    setLockMessage(res.message);
  };

  if (leftRoom) {
    return (
      <div className={styles.shell}>
        <div className={styles.layout} style={{ justifyContent: "center", padding: 24 }}>
          <h1 style={{ margin: 0, fontSize: 20 }}>ルームを閉じました</h1>
          <p style={{ color: "var(--text-muted)" }}>この端末の会話は消去されました。</p>
          <Button fullWidth onClick={() => setLeftRoom(false)}>
            ホームに戻る
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.shell}>
      <div className={styles.layout}>
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <span
              className={styles.brandBadge}
              role="status"
              aria-live="polite"
              aria-label="相手はオフライン"
            >
              <BrandMark size={23} />
              <span className={styles.presenceDot} aria-hidden="true" />
            </span>
            <WispWordmark height={26} />
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => showToast("相手はオフラインです")}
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
                setWatchOpen((v) => !v);
              }}
              aria-label={watchOpen ? "いっしょに見るを閉じる" : "いっしょに見る"}
              title={watchOpen ? "いっしょに見るを閉じる" : "いっしょに見る"}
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
            >
              {canvasOpen ? <MessageIcon size={19} /> : <PenIcon size={18} />}
            </button>
            <button
              type="button"
              className={`${styles.iconBtn} ${settingsOpen ? styles.iconBtnActive : ""}`}
              onClick={() => setSettingsOpen(true)}
              aria-label="設定"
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
          {canvasOpen ? (
            <div className={styles.canvasPanel}>
              <DrawingToolbar
                color={penColor}
                width={penWidth}
                hasPhoto={false}
                disabled={false}
                onColorChange={setPenColor}
                onWidthChange={setPenWidth}
                onUndo={() => {
                  const last = ownStrokeIds[ownStrokeIds.length - 1];
                  if (!last) return;
                  setOwnStrokeIds((prev) => prev.slice(0, -1));
                  setStrokes((prev) => prev.filter((s) => s.id !== last));
                }}
                onPickPhoto={() => showToast("相手がオフラインです")}
                onClearPhoto={() => undefined}
              />
              <DrawingCanvas
                strokes={strokes}
                liveStrokes={[]}
                color={penColor}
                width={penWidth}
                sessionId={sessionId}
                onStrokePreview={() => undefined}
                onStrokeComplete={(stroke) => {
                  setStrokes((prev) => [...prev, stroke]);
                  setOwnStrokeIds((prev) => [...prev, stroke.id]);
                }}
              />
            </div>
          ) : (
            <div className={styles.room}>
              {/* Same panel the real room shows while the peer is offline. */}
              {watchOpen && (
                <div className={styles.watch}>
                  <WatchPanel
                    playback={null}
                    disabled
                    onOpen={() => undefined}
                    onControl={() => undefined}
                    onClose={() => setWatchOpen(false)}
                  />
                </div>
              )}
              <div className={styles.chat}>
                <div className={styles.messages}>
                  <MessageList
                    messages={messages}
                    onReply={(msg) => {
                      setReplyTarget(msg);
                      messageTextareaRef.current?.focus();
                    }}
                  />
                </div>
                <MessageInput
                  onSend={sendMessage}
                  replyTarget={replyTarget}
                  onCancelReply={() => setReplyTarget(null)}
                  textareaRef={messageTextareaRef}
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
                <p className={styles.sheetDesc}>相手はまだ参加していないか、オフラインです。</p>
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
                <p className={styles.sheetLabel}>セキュリティロック</p>
                <Button
                  variant="secondary"
                  fullWidth
                  onClick={() => {
                    setPinFormOpen((v) => !v);
                    setLockMessage(null);
                  }}
                >
                  {pinFormOpen ? "PIN変更を閉じる" : "PINを変更する"}
                </Button>
                {pinFormOpen && (
                  <div className={styles.sheetActions}>
                    <Input
                      id="decoy-current-pin"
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
                      id="decoy-next-pin"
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
                      id="decoy-next-pin-confirm"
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
                      disabled={currentPin.length < 4 || nextPin.length < 4}
                      onClick={() => void handleChangePin()}
                    >
                      PINを更新する
                    </Button>
                  </div>
                )}
                {lockMessage && <p className={styles.sheetHint}>{lockMessage}</p>}
              </div>

              <div className={styles.sheetDivider} />

              <Button
                variant="danger"
                fullWidth
                onClick={() => {
                  setSettingsOpen(false);
                  setMessages([]);
                  setStrokes([]);
                  setLeftRoom(true);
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
