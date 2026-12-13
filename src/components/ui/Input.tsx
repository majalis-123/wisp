import { useState } from "react";
import { EyeIcon, EyeOffIcon } from "./Icons";
import styles from "./Input.module.css";

type InputProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  autoComplete?: string;
  type?: "text" | "password";
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  passwordToggle?: boolean;
};

export function Input({
  id,
  label,
  value,
  onChange,
  placeholder,
  maxLength,
  autoComplete = "off",
  type = "text",
  inputMode,
  passwordToggle = false,
}: InputProps) {
  const [revealed, setRevealed] = useState(false);
  const showToggle = type === "password" && passwordToggle;
  const effectiveType = showToggle && revealed ? "text" : type;

  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <div className={styles.inputWrap}>
        <input
          id={id}
          className={`${styles.input} ${showToggle ? styles.inputWithToggle : ""}`}
          type={effectiveType}
          inputMode={inputMode}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete={autoComplete}
          enterKeyHint="go"
        />
        {showToggle && (
          <button
            type="button"
            className={styles.toggleBtn}
            onClick={() => setRevealed((v) => !v)}
            aria-label={revealed ? `${label}を隠す` : `${label}を表示`}
            aria-pressed={revealed}
          >
            {revealed ? <EyeOffIcon size={17} /> : <EyeIcon size={17} />}
          </button>
        )}
      </div>
    </div>
  );
}
