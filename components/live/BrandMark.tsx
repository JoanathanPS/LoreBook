import Link from "next/link";
import styles from "./play.module.css";

export function BrandMark() {
  return (
    <Link href="/" className={styles.brand}>
      LoreBook <span>Live</span>
    </Link>
  );
}
