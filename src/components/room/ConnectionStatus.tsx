import styles from "./ConnectionStatus.module.css";
import type { ConnectionState } from "@/types/protocol";

const LABELS: Record<ConnectionState, string> = {
  idle: "—",
  connecting: "接続中",
  waiting: "待機中",
  verifying: "検証中",
  connected: "接続済み",
  "peer-disconnected": "相手が切断",
  reconnecting: "再接続中",
  closed: "終了",
};

export function ConnectionStatus({ state }: { state: ConnectionState }) {
  const isConnected = state === "connected";
  return (
    <div
      className={`${styles.status} ${isConnected ? styles.connected : ""}`}
      role="status"
      aria-live="polite"
    >
      <span className={`${styles.dot} ${isConnected ? styles.on : ""}`} aria-hidden="true" />
      <span>{LABELS[state]}</span>
    </div>
  );
}
