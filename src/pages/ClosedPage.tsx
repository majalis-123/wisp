import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import layout from "@/styles/page-layout.module.css";
import styles from "./ClosedPage.module.css";

export function ClosedPage() {
  const navigate = useNavigate();

  useEffect(() => {
    window.history.pushState(null, "", "/closed");
    const handlePopState = () => {
      navigate("/closed", { replace: true });
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [navigate]);

  return (
    <div className={layout.page}>
      <div className={`${layout.card} ${styles.card}`}>
        <h1 className={layout.title}>ルームを閉じました</h1>
        <p className={styles.message}>
          この端末の会話は消去されました。
        </p>
        <Button fullWidth onClick={() => navigate("/", { replace: true })}>
          ホームに戻る
        </Button>
      </div>
    </div>
  );
}
