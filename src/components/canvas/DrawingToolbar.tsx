import { ALLOWED_COLORS, type AllowedColor, PEN_WIDTHS } from "@/types/protocol";
import { UndoIcon } from "@/components/ui/Icons";
import styles from "./DrawingToolbar.module.css";

type DrawingToolbarProps = {
  color: AllowedColor;
  width: number;
  onColorChange: (color: AllowedColor) => void;
  onWidthChange: (width: number) => void;
  onUndo: () => void;
};

const WIDTHS = PEN_WIDTHS;

export function DrawingToolbar({
  color,
  width,
  onColorChange,
  onWidthChange,
  onUndo,
}: DrawingToolbarProps) {
  return (
    <div className={styles.toolbar}>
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
