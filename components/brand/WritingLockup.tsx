import { BrandMark } from "./Logo";
import styles from "./WritingLockup.module.css";

/**
 * The hero logo, written in: "LORE" is traced in ink like a pen stroke,
 * then fills; the book opens and "BOOK" settles underneath. Pure CSS on an
 * SVG text stroke, so it runs before any JavaScript loads. Reduced motion
 * shows the finished lockup.
 */
export function WritingLockup({ label = "LoreBook" }: { label?: string }) {
  return (
    <span className={styles.lockup} role="img" aria-label={label}>
      <span className={styles.mark}>
        <BrandMark size={0} className={styles.markSvg} />
      </span>
      <svg className={styles.words} viewBox="0 0 300 132" aria-hidden>
        <text x="150" y="92" textAnchor="middle" className={styles.lore}>
          LORE
        </text>
        <text x="150" y="124" textAnchor="middle" className={styles.book}>
          BOOK
        </text>
      </svg>
    </span>
  );
}
