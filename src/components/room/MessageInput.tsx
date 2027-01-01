import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type RefObject,
} from "react";
import { MAX_MESSAGE_LENGTH, type ChatMessage } from "@/types/protocol";
import type { SendMessageOptions } from "@/features/room/useRoom";
import { validateMessage } from "@/lib/validation";
import { useAppLock } from "@/features/lock/AppLockContext";
import { formatPhotoSize, isSupportedImageFile } from "@/features/media/photoCrypto";
import { extractFirstLinkUrl, resolvePreviewUrl } from "@/features/room/linkHelpers";
import { sanitizeReplyExcerpt } from "@/features/room/replyHelpers";
import { CloseIcon, PhotoIcon, SendIcon } from "@/components/ui/Icons";
import {
  SINGLE_LINE_TEXTAREA_HEIGHT,
  computeTextareaHeight,
  shouldSubmitOnKeyDown,
  showsPickerClosed,
} from "./messageInputHelpers";
import styles from "./MessageInput.module.css";

type SelectedPhoto = {
  file: File;
  previewUrl: string;
  sizeLabel: string;
};

type MessageInputProps = {
  onSend: (text: string, options?: SendMessageOptions) => Promise<boolean>;
  replyTarget?: ChatMessage | null;
  onCancelReply?: () => void;
  /** Told when the photo picker opens over the page and when it is gone. */
  onPickingPhotoChange?: (picking: boolean) => void;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
};

export function MessageInput({
  onSend,
  replyTarget = null,
  onCancelReply,
  onPickingPhotoChange,
  textareaRef: externalTextareaRef,
  disabled,
}: MessageInputProps) {
  const { unlocked, suppressNextHideLock, clearHideLockSuppression } = useAppLock();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [selectedPhoto, setSelectedPhoto] = useState<SelectedPhoto | null>(null);
  const [pickingPhoto, setPickingPhoto] = useState(false);
  const [approvedPreviewUrl, setApprovedPreviewUrl] = useState<string | null>(null);

  const sendingRef = useRef(false);
  const unlockedRef = useRef(unlocked);
  unlockedRef.current = unlocked;
  const isComposingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);
  const pickerOpenedAtRef = useRef(0);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const internalTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = externalTextareaRef ?? internalTextareaRef;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedPhotoRef = useRef<SelectedPhoto | null>(null);
  selectedPhotoRef.current = selectedPhoto;

  useEffect(() => {
    return () => {
      if (selectedPhotoRef.current) {
        URL.revokeObjectURL(selectedPhotoRef.current.previewUrl);
      }
    };
  }, []);

  useEffect(() => {
    if (!unlocked) {
      setText("");
      setError(null);
      setApprovedPreviewUrl(null);
      setSelectedPhoto((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl);
        return null;
      });
    }
  }, [unlocked]);

  useEffect(() => {
    const input = fileInputRef.current;
    if (!input) return;
    const handleCancel = () => {
      setPickingPhoto(false);
      clearHideLockSuppression();
    };
    input.addEventListener("cancel", handleCancel);
    return () => {
      input.removeEventListener("cancel", handleCancel);
    };
  }, [clearHideLockSuppression]);

  // The iPhone picker covers a page that still counts as visible and focused.
  // Should it close without an event, the next touch, key or (where it can be
  // trusted) the returning focus shows it is gone.
  useEffect(() => {
    if (!pickingPhoto) return;
    onPickingPhotoChange?.(true);
    const closeOn = (signal: "input" | "focus") => () => {
      const sinceOpenedMs = performance.now() - pickerOpenedAtRef.current;
      const hasTouchScreen = navigator.maxTouchPoints > 0;
      if (showsPickerClosed({ signal, sinceOpenedMs, hasTouchScreen })) {
        setPickingPhoto(false);
      }
    };
    const handleInput = closeOn("input");
    const handleFocus = closeOn("focus");
    window.addEventListener("pointerdown", handleInput, true);
    window.addEventListener("keydown", handleInput, true);
    window.addEventListener("focus", handleFocus);
    return () => {
      window.removeEventListener("pointerdown", handleInput, true);
      window.removeEventListener("keydown", handleInput, true);
      window.removeEventListener("focus", handleFocus);
      onPickingPhotoChange?.(false);
    };
  }, [pickingPhoto, onPickingPhotoChange]);

  useEffect(() => {
    if (replyTarget && !disabled) {
      textareaRef.current?.focus();
    }
  }, [replyTarget?.id, disabled, textareaRef]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    const pill = pillRef.current;
    if (!el || !pill) return;

    const setHeight = (px: number) => pill.style.setProperty("--text-height", `${px}px`);
    setHeight(SINGLE_LINE_TEXTAREA_HEIGHT);
    if (text !== "") setHeight(computeTextareaHeight(el.scrollHeight));
  }, [text, textareaRef]);

  // The field gets less than that height when the screen is low, so whether it
  // has to scroll depends on the size it ends up with.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const updateOverflow = () => {
      const scrolls = el.scrollHeight > el.clientHeight + 1;
      el.style.overflowY = scrolls ? "auto" : "hidden";
      if (scrolls && el.selectionEnd === el.value.length) el.scrollTop = el.scrollHeight;
    };
    updateOverflow();
    const observer = new ResizeObserver(updateOverflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, textareaRef]);

  const handleChange = (value: string) => {
    setText(value);
    if (error) setError(null);
  };

  const clearSelectedPhoto = () => {
    setSelectedPhoto((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  };

  const handlePickPhoto = () => {
    if (disabled || sending) return;
    setError(null);
    setPickingPhoto(true);
    pickerOpenedAtRef.current = performance.now();
    suppressNextHideLock();
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setPickingPhoto(false);
    clearHideLockSuppression();
    const file = e.target.files?.[0];
    // Reset input value so picking the same image again still triggers onChange.
    e.target.value = "";
    if (!file) return;

    if (!isSupportedImageFile(file)) {
      setError("対応していない画像形式です");
      return;
    }

    setError(null);
    const previewUrl = URL.createObjectURL(file);
    setSelectedPhoto((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return {
        file,
        previewUrl,
        sizeLabel: formatPhotoSize(file.size),
      };
    });
  };

  const restoreFailedMessage = (failedText: string, hasPhoto: boolean) => {
    if (!unlockedRef.current) return;
    if (failedText) {
      setText((current) => (current ? `${failedText}\n${current}` : failedText));
    }
    if (!hasPhoto) {
      setError("送信できませんでした。通信環境を確認してもう一度お試しください");
    }
  };

  const handleSend = async () => {
    if (sendingRef.current || disabled) return;

    const trimmed = text.trim();
    const photoToSend = selectedPhotoRef.current;
    const hasPhoto = Boolean(photoToSend);
    const validationError = validateMessage(trimmed, hasPhoto);
    if (validationError) {
      setError(validationError);
      return;
    }

    const wasFocused =
      typeof document !== "undefined" && document.activeElement === textareaRef.current;
    const replyToSend = replyTarget;
    const previewToSend = hasPhoto ? null : resolvePreviewUrl(trimmed, approvedPreviewUrl);
    sendingRef.current = true;
    setSending(true);
    setError(null);
    setApprovedPreviewUrl(null);
    if (!hasPhoto) {
      isComposingRef.current = false;
      setText("");
    }
    if (wasFocused) {
      textareaRef.current?.focus({ preventScroll: true });
    }

    try {
      const sent = await onSend(trimmed, {
        replyTo: replyToSend,
        photoFile: photoToSend?.file ?? null,
        previewUrl: previewToSend,
      });
      if (sent) {
        if (hasPhoto) {
          setText((current) => (current.trim() === trimmed ? "" : current));
          clearSelectedPhoto();
        }
      } else {
        restoreFailedMessage(hasPhoto ? "" : trimmed, hasPhoto);
      }
    } catch {
      restoreFailedMessage(hasPhoto ? "" : trimmed, hasPhoto);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const linkUrl = selectedPhoto ? null : extractFirstLinkUrl(text);
  const previewEnabled = linkUrl !== null && linkUrl === approvedPreviewUrl;

  const canSubmit = !disabled && !sending && (Boolean(text.trim()) || Boolean(selectedPhoto));

  const hasStrips = Boolean(replyTarget || selectedPhoto || linkUrl);

  return (
    <div className={styles.container} data-keep-keyboard="true">
      {hasStrips && (
        <div className={styles.strips}>
          {replyTarget && (
            <div className={styles.replyBar} role="region" aria-label="返信先">
              <div className={styles.replyMeta}>
                <span className={styles.replyLabel}>
                  {replyTarget.isOwn ? "自分への返信" : "相手への返信"}
                </span>
                <span className={styles.replyExcerptRow}>
                  {replyTarget.photo && <PhotoIcon size={12} className={styles.replyPhotoIcon} />}
                  <span className={styles.replyExcerpt}>
                    {sanitizeReplyExcerpt(replyTarget.text, Boolean(replyTarget.photo))}
                  </span>
                </span>
              </div>
              <button
                type="button"
                className={styles.stripCloseBtn}
                onClick={() => onCancelReply?.()}
                aria-label="返信をキャンセル"
              >
                <CloseIcon size={15} />
              </button>
            </div>
          )}

          {selectedPhoto && (
            <div className={styles.photoBar} role="region" aria-label="選択中の写真">
              <img
                src={selectedPhoto.previewUrl}
                alt="選択中の写真プレビュー"
                className={styles.photoThumb}
              />
              <div className={styles.photoMeta}>
                <span className={styles.photoTitle}>
                  {sending ? "暗号化して送信中..." : "写真を添付"}
                </span>
                <span className={styles.photoSub}>
                  {sending ? "自動で圧縮・暗号化しています" : `${selectedPhoto.sizeLabel}・Exif自動削除`}
                </span>
              </div>
              <button
                type="button"
                className={styles.stripCloseBtn}
                onClick={clearSelectedPhoto}
                disabled={sending}
                aria-label="写真の添付を取り消す"
              >
                <CloseIcon size={15} />
              </button>
            </div>
          )}

          {linkUrl && (
            <button
              type="button"
              role="switch"
              aria-checked={previewEnabled}
              className={styles.previewToggle}
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setApprovedPreviewUrl(previewEnabled ? null : linkUrl)}
              disabled={disabled || sending}
            >
              <span className={styles.previewToggleText}>
                <span className={styles.previewToggleTitle}>リンクのプレビューを付ける</span>
                <span className={styles.previewToggleSub}>
                  オンにすると、このURLだけサーバーに送られます
                </span>
              </span>
              <span className={styles.previewSwitch} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className={styles.fileInput}
        onChange={handleFileChange}
        tabIndex={-1}
        aria-hidden="true"
      />

      <div ref={pillRef} className={styles.pill}>
        <button
          type="button"
          className={styles.attachBtn}
          onClick={handlePickPhoto}
          disabled={disabled || sending}
          aria-label="写真を選択"
          title="写真を選択"
        >
          <PhotoIcon size={19} />
        </button>
        <textarea
          ref={textareaRef}
          className={styles.input}
          rows={1}
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
            lastCompositionEndAtRef.current = performance.now();
          }}
          onKeyDown={(e) => {
            const isCoarsePointer =
              typeof window !== "undefined" &&
              Boolean(window.matchMedia?.("(pointer: coarse)").matches);
            const shouldSend = shouldSubmitOnKeyDown({
              key: e.key,
              shiftKey: e.shiftKey,
              altKey: e.altKey,
              ctrlKey: e.ctrlKey,
              metaKey: e.metaKey,
              isComposing: e.nativeEvent.isComposing,
              keyCode: e.keyCode,
              composingRef: isComposingRef.current,
              lastCompositionEndAt: lastCompositionEndAtRef.current,
              now: performance.now(),
              isCoarsePointer,
            });
            if (!shouldSend) return;
            e.preventDefault();
            void handleSend();
          }}
          placeholder={selectedPhoto ? "コメントを追加（省略可）" : "メッセージ"}
          maxLength={MAX_MESSAGE_LENGTH}
          disabled={disabled}
          aria-label="メッセージ入力"
        />
        <button
          type="button"
          className={styles.sendBtn}
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void handleSend()}
          disabled={!canSubmit}
          aria-label="送信"
        >
          <SendIcon size={17} />
        </button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
