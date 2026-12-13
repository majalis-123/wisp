import { Link } from "react-router-dom";
import { Button } from "@/components/ui/Button";
import layout from "@/styles/page-layout.module.css";
import styles from "./NotFoundPage.module.css";

export function NotFoundPage() {
  return (
    <div className={layout.page}>
      <div className={`${layout.card} ${styles.card}`}>
        <h1 className={layout.title}>ページが見つかりません</h1>
        <Link to="/">
          <Button fullWidth>最初に戻る</Button>
        </Link>
      </div>
    </div>
  );
}
