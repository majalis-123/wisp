import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/types/protocol";
import {
  SWIPE_TRIGGER_PX,
  evaluateSwipeMove,
  type SwipeDirectionLock,
} from "@/features/room/replyHelpers";
import { isMessageReadable } from "@/features/room/messageLifecycle";
import { formatLinkHost, parseMessageSegments } from "@/features/room/linkHelpers";
import { CloseIcon, ExternalLinkIcon, PhotoIcon, ReplyIcon } from "@/components/ui/Icons";
import styles from "./FloatingMessage.module.css";

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
}

type LightboxState = {
  objectUrl: string;
  width: number;
  height: number;
};

type MessageRowProps = {
  msg: ChatMessage;
  sameSenderAsPrev: boolean;
  highlighted: boolean;
  registerRowEl: (id: string, el: HTMLDivElement | null) => void;
  onReply?: (msg: ChatMessage) => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenPhoto: (photo: LightboxState) => void;
};

function SwipeableMessageRow({
  msg,
  sameSenderAsPrev,
  highlighted,
  registerRowEl,
  onReply,
  onJumpToMessage,
  onOpenPhoto,
}: MessageRowProps) {
  const rowElRef = useRef<HTMLDivElement | null>(null);
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [ready, setReady] = useState(false);

  const gestureRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lock: SwipeDirectionLock;
    triggered: boolean;
    hapticFired: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    lock: "none",
    triggered: false,
    hapticFired: false,
  });

  const onReplyRef = useRef(onReply);
  onReplyRef.current = onReply;
  const msgRef = useRef(msg);
  msgRef.current = msg;

  useEffect(() => {
    const el = rowElRef.current;
    if (!el || !onReply) return;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      gestureRef.current = {
        active: true,
        startX: t.clientX,
        startY: t.clientY,
        lock: "none",
        triggered: false,
        hapticFired: false,
      };
    };

    const handleTouchMove = (e: TouchEvent) => {
      const g = gestureRef.current;
      if (!g.active || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - g.startX;
      const dy = t.clientY - g.startY;
      const result = evaluateSwipeMove({
        startX: g.startX,
        dx,
        dy,
        lock: g.lock,
      });
      g.lock = result.lock;

      if (result.lock === "vertical") {
        g.active = false;
        setDragging(false);
        setOffsetX(0);
        setReady(false);
        return;
      }

      if (result.lock === "horizontal") {
        if (e.cancelable) e.preventDefault();
        g.triggered = result.triggered;
        if (result.triggered && !g.hapticFired) {
          g.hapticFired = true;
          if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
            navigator.vibrate(12);
          }
        } else if (!result.triggered && g.hapticFired) {
          g.hapticFired = false;
        }
        setDragging(true);
        setOffsetX(result.offsetX);
        setReady(result.triggered);
      }
    };

    const finishGesture = (commit: boolean) => {
      const g = gestureRef.current;
      if (!g.active) return;
      const shouldReply = commit && g.lock === "horizontal" && g.triggered;
      g.active = false;
      g.lock = "none";
      g.triggered = false;
      g.hapticFired = false;
      setDragging(false);
      setOffsetX(0);
      setReady(false);
      if (shouldReply) {
        onReplyRef.current?.(msgRef.current);
      }
    };

    const handleTouchEnd = () => finishGesture(true);
    const handleTouchCancel = () => finishGesture(false);

    el.addEventListener("touchstart", handleTouchStart, { passive: true });
    el.addEventListener("touchmove", handleTouchMove, { passive: false });
    el.addEventListener("touchend", handleTouchEnd, { passive: true });
    el.addEventListener("touchcancel", handleTouchCancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", handleTouchStart);
      el.removeEventListener("touchmove", handleTouchMove);
      el.removeEventListener("touchend", handleTouchEnd);
      el.removeEventListener("touchcancel", handleTouchCancel);
    };
  }, [Boolean(onReply)]);

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      rowElRef.current = node;
      registerRowEl(msg.id, node);
    },
    [msg.id, registerRowEl],
  );

  const absOffset = Math.abs(offsetX);
  const swipeProgress = Math.min(1, absOffset / (SWIPE_TRIGGER_PX * 0.85));
  const indicatorSide = offsetX < 0 ? "right" : "left";

  const isPhotoOnly = Boolean(msg.photo) && !msg.text && !msg.replyTo && !msg.linkPreview;
  const photo = msg.photo;
  const linkPreview = msg.linkPreview;
  const textSegments = msg.text.length > 0 ? parseMessageSegments(msg.text) : [];

  return (
    <div
      ref={setRef}
      className={`${styles.rowWrap} ${sameSenderAsPrev ? styles.compact : ""}`}
    >
      {absOffset > 2 && (
        <span
          className={`${styles.swipeIndicator} ${
            indicatorSide === "right" ? styles.swipeIndicatorRight : styles.swipeIndicatorLeft
          } ${ready ? styles.swipeIndicatorReady : ""}`}
          style={{
            opacity: swipeProgress,
            transform: `translateY(-50%) scale(${0.65 + swipeProgress * 0.35})`,
          }}
          aria-hidden="true"
        >
          <ReplyIcon size={16} />
        </span>
      )}

      <div
        className={`${styles.row} ${msg.isOwn ? styles.rowOwn : styles.rowOther} ${
          dragging ? styles.rowDragging : styles.rowSpring
        }`}
        style={offsetX !== 0 ? { transform: `translate3d(${offsetX}px, 0, 0)` } : undefined}
      >
        {msg.isOwn && onReply && (
          <button
            type="button"
            className={styles.hoverReplyBtn}
            data-keep-keyboard="true"
            onClick={() => onReply(msg)}
            aria-label="このメッセージに返信"
            title="返信"
          >
            <ReplyIcon size={15} />
          </button>
        )}

        {msg.isOwn && (
          <time className={styles.time} dateTime={new Date(msg.sentAt).toISOString()}>
            {formatTime(msg.sentAt)}
          </time>
        )}

        <div
          className={`${styles.bubble} ${msg.isOwn ? styles.own : styles.other} ${
            isPhotoOnly ? styles.bubblePhotoOnly : ""
          } ${highlighted ? styles.bubbleHighlight : ""}`}
        >
          {msg.replyTo && (
            <button
              type="button"
              className={`${styles.quote} ${msg.isOwn ? styles.quoteOwn : styles.quoteOther}`}
              onClick={() => onJumpToMessage(msg.replyTo!.messageId)}
            >
              <span className={styles.quoteAuthor}>
                {msg.replyTo.authorIsOwn ? "自分" : "相手"}
              </span>
              <span className={styles.quoteBody}>
                {msg.replyTo.hasPhoto && <PhotoIcon size={12} className={styles.quoteIcon} />}
                <span className={styles.quoteText}>
                  {msg.replyTo.excerpt || (msg.replyTo.hasPhoto ? "写真" : "")}
                </span>
              </span>
            </button>
          )}

          {photo && (
            <div
              className={styles.photoFrame}
              style={{
                aspectRatio: `${photo.width} / ${photo.height}`,
              }}
            >
              {photo.status === "ready" && photo.objectUrl ? (
                <button
                  type="button"
                  className={styles.photoBtn}
                  onClick={() =>
                    onOpenPhoto({
                      objectUrl: photo.objectUrl!,
                      width: photo.width,
                      height: photo.height,
                    })
                  }
                  aria-label="写真を拡大表示"
                >
                  <img
                    src={photo.objectUrl}
                    alt="送信された写真"
                    className={styles.photoImg}
                    decoding="async"
                  />
                </button>
              ) : photo.status === "loading" ? (
                <div className={styles.photoSkeleton} aria-label="写真を読み込み中">
                  <PhotoIcon size={22} />
                </div>
              ) : (
                <div className={styles.photoUnavailable}>
                  <PhotoIcon size={20} />
                  <span>
                    {photo.status === "expired"
                      ? "写真は期限切れまたは削除されました"
                      : "写真を読み込めませんでした"}
                  </span>
                </div>
              )}
            </div>
          )}

          {textSegments.length > 0 && (
            <p className={styles.text}>
              {textSegments.map((seg, idx) =>
                seg.type === "link" ? (
                  <a
                    key={idx}
                    href={seg.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${styles.inlineLink} ${
                      msg.isOwn ? styles.inlineLinkOwn : styles.inlineLinkOther
                    }`}
                  >
                    {seg.value}
                  </a>
                ) : (
                  <span key={idx}>{seg.value}</span>
                ),
              )}
            </p>
          )}

          {linkPreview && (
            <a
              href={linkPreview.url}
              target="_blank"
              rel="noopener noreferrer"
              className={`${styles.linkCard} ${
                msg.isOwn ? styles.linkCardOwn : styles.linkCardOther
              }`}
            >
              {linkPreview.imageDataUrl && (
                <div className={styles.linkCardMedia}>
                  <img
                    src={linkPreview.imageDataUrl}
                    alt=""
                    className={styles.linkCardImg}
                    decoding="async"
                  />
                </div>
              )}
              <div className={styles.linkCardBody}>
                <span className={styles.linkCardSite}>
                  <span className={styles.linkCardSiteText}>
                    {linkPreview.siteName || formatLinkHost(linkPreview.url)}
                  </span>
                  <ExternalLinkIcon size={11} className={styles.linkCardSiteIcon} />
                </span>
                <span className={styles.linkCardTitle}>{linkPreview.title}</span>
                {linkPreview.description && (
                  <span className={styles.linkCardDesc}>{linkPreview.description}</span>
                )}
              </div>
            </a>
          )}
        </div>

        {!msg.isOwn && (
          <time className={styles.time} dateTime={new Date(msg.sentAt).toISOString()}>
            {formatTime(msg.sentAt)}
          </time>
        )}

        {!msg.isOwn && onReply && (
          <button
            type="button"
            className={styles.hoverReplyBtn}
            data-keep-keyboard="true"
            onClick={() => onReply(msg)}
            aria-label="このメッセージに返信"
            title="返信"
          >
            <ReplyIcon size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

export function MessageList({
  messages,
  onReply,
  onVisiblePeerMessages,
}: {
  messages: ChatMessage[];
  onReply?: (msg: ChatMessage) => void;
  /** Told which of the peer's messages can be read right now, on every change. */
  onVisiblePeerMessages?: (ids: string[]) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const lastCountRef = useRef(0);
  const rowElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const prevCount = lastCountRef.current;
    lastCountRef.current = messages.length;
    if (messages.length <= prevCount) return;

    const latest = messages[messages.length - 1];
    // With flex-direction: column-reverse, scrollTop === 0 is always the bottom edge.
    // Snap to bottom when the user sent a message or was already near the bottom.
    if (latest?.isOwn || Math.abs(el.scrollTop) < 60) {
      el.scrollTop = 0;
    }
  }, [messages]);

  const covered = lightbox !== null;
  useEffect(() => {
    if (!onVisiblePeerMessages) return;
    const list = containerRef.current;
    if (!list || covered) {
      onVisiblePeerMessages([]);
      return;
    }

    const report = () => {
      const listRect = list.getBoundingClientRect();
      const ids: string[] = [];
      for (const msg of messages) {
        // A photo that has not loaded has not been seen.
        if (msg.isOwn || msg.photo?.status === "loading" || msg.photo?.status === "error") continue;
        const row = rowElementsRef.current.get(msg.id);
        if (row && isMessageReadable(row.getBoundingClientRect(), listRect)) ids.push(msg.id);
      }
      onVisiblePeerMessages(ids);
    };

    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(report);
    };
    report();
    list.addEventListener("scroll", schedule, { passive: true });
    // Time spent in the background is not time spent reading.
    document.addEventListener("visibilitychange", report);
    const observer = new ResizeObserver(schedule);
    observer.observe(list);
    if (list.firstElementChild) observer.observe(list.firstElementChild);
    return () => {
      cancelAnimationFrame(frame);
      list.removeEventListener("scroll", schedule);
      document.removeEventListener("visibilitychange", report);
      observer.disconnect();
    };
  }, [messages, covered, onVisiblePeerMessages]);

  useEffect(() => {
    return () => onVisiblePeerMessages?.([]);
  }, [onVisiblePeerMessages]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightbox(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightbox]);

  // Close lightbox automatically if messages are cleared (e.g. app lock).
  useEffect(() => {
    if (messages.length === 0 && lightbox) {
      setLightbox(null);
    }
  }, [messages.length, lightbox]);

  const registerRowEl = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) {
      rowElementsRef.current.set(id, el);
    } else {
      rowElementsRef.current.delete(id);
    }
  }, []);

  const handleJumpToMessage = useCallback((messageId: string) => {
    const target = rowElementsRef.current.get(messageId);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedId(messageId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedId((current) => (current === messageId ? null : current));
    }, 1500);
  }, []);

  if (messages.length === 0) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>まだメッセージはありません</p>
      </div>
    );
  }

  return (
    <>
      <div ref={containerRef} className={styles.list} aria-label="メッセージ">
        <div className={styles.inner}>
          {messages.map((msg, i) => {
            const prev = messages[i - 1];
            const sameSenderAsPrev = Boolean(prev && prev.isOwn === msg.isOwn);
            return (
              <SwipeableMessageRow
                key={msg.id}
                msg={msg}
                sameSenderAsPrev={sameSenderAsPrev}
                highlighted={highlightedId === msg.id}
                registerRowEl={registerRowEl}
                onReply={onReply}
                onJumpToMessage={handleJumpToMessage}
                onOpenPhoto={setLightbox}
              />
            );
          })}
        </div>
      </div>

      {lightbox && (
        <div
          className={styles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="写真プレビュー"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            className={styles.lightboxClose}
            onClick={(e) => {
              e.stopPropagation();
              setLightbox(null);
            }}
            aria-label="閉じる"
          >
            <CloseIcon size={20} />
          </button>
          <img
            src={lightbox.objectUrl}
            alt="拡大された写真"
            className={styles.lightboxImg}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
}
