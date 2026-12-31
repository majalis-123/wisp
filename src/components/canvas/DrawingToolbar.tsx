import { useEffect, useRef, type ChangeEvent } from "react";
import { ALLOWED_COLORS, type AllowedColor, PEN_WIDTHS } from "@/types/protocol";
import { PhotoIcon, UndoIcon } from "@/components/ui/Icons";
import { useAppLock } from "@/features/lock/AppLockContext";
import styles from "./DrawingToolbar.module.css";

type DrawingToolbarProps = {
  color: AllowedColor;
  width: number;
  hasPhoto: boolean;
  photoBusy?: boolean;
  disabled?: boolean;
  onColorChange: (color: AllowedColor) => void;
  onWidthChange: (width: number) => void;
  onUndo: () => void;
  onPickPhoto: (file: File) => void;
  onClearPhoto: () => void;
};

const WIDTHS = PEN_WIDTHS;

export function DrawingToolbar({
  color,
  width,
  hasPhoto,
  photoBusy,
  disabled,
  onColorChange,
  onWidthChange,
  onUndo,
  onPickPhoto,
  onClearPhoto,
}: DrawingToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { suppressNextHideLock, clearHideLockSuppression } = useAppLock();

  useEffect(() => {
    const input = fileInputRef.current;
    if (!input) return;
    const handleCancel = () => {
      clearHideLockSuppression();
    };
    input.addEventListener("cancel", handleCancel);
    return () => {
      input.removeEventListener("cancel", handleCancel);
    };
  }, [clearHideLockSuppression]);

  const handlePickPhoto = () => {
    if (disabled || photoBusy) return;
    suppressNextHideLock();
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    clearHideLockSuppression();
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) onPickPhoto(file);
  };

  return (
    <div className={styles.toolbar}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className={styles.fileInput}
        onChange={handleFileChange}
        tabIndex={-1}
        aria-hidden="true"
      />
      <button
        type="button"
        className={`${styles.photoBtn} ${hasPhoto ? styles.photoBtnActive : ""}`}
        onClick={handlePickPhoto}
        disabled={disabled || photoBusy}
        aria-label="写真を貼る"
        title="写真を貼る"
      >
        <PhotoIcon size={17} />
      </button>
      {hasPhoto && (
        <button
          type="button"
          className={styles.photoBtn}
          onClick={onClearPhoto}
          disabled={disabled || photoBusy}
          aria-label="写真を外す"
          title="写真を外す"
        >
          ×
        </button>
      )}
      <div className={styles.colors} role="group" aria-label="ペン色">
        {ALLOWED_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className={`${styles.colorBtn} ${color === c ? styles.active : ""}`}
            style={{ "--swatch": c } as React.CSSProperties}
            onClick={() => onColorChange(c)}
            aria-label={`色を選択`}
            aria-pressed={color === c}
          />
        ))}
      </div>
      <div className={styles.widths} role="group" aria-label="ペン太さ">
        {WIDTHS.map((w) => (
          <button
            key={w}
            type="button"
            className={`${styles.widthBtn} ${width === w ? styles.active : ""}`}
            onClick={() => onWidthChange(w)}
            aria-pressed={width === w}
          >
            <span className={styles.widthDot} style={{ width: w + 4, height: w + 4 }} />
          </button>
        ))}
      </div>
      <button type="button" className={styles.undoBtn} onClick={onUndo} aria-label="取り消し">
        <UndoIcon size={17} />
      </button>
    </div>
  );
}
