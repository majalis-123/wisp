import styles from "./Loading.module.css";

export function Loading({ text = "接続中..." }: { text?: string }) {
  return (
    <div className={styles.loading} role="status" aria-live="polite">
      <div className={styles.spinner} aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}
