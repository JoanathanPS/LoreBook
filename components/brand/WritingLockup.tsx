import styles from "./WritingLockup.module.css";

/**
 * The hero logo. The book stands closed on its spine, then both halves swing
 * outward from the centre (a real 3D turn, CSS perspective); then "LORE" is traced in ink like
 * a pen stroke and fills, and "BOOK" settles underneath. Pure CSS, so it runs
 * before any JavaScript loads. Reduced motion shows the finished lockup.
 */
const COVER_LEFT = "M2.6 6.4v12c3.6-.3 6.8.5 9.4 2.3";
const COVER_RIGHT = "M12 20.7c2.6-1.8 5.8-2.6 9.4-2.3v-12";
const LEFT = "M12 6.2c-1.9-1.6-4.6-2.4-7.6-2.2v12.6c3-.2 5.7.6 7.6 2.2Z";
const RIGHT = "M12 6.2c1.9-1.6 4.6-2.4 7.6-2.2v12.6c-3-.2-5.7.6-7.6 2.2Z";

/** Each half is its own box so both can turn in 3D around the spine. */
function OpeningBook() {
  return (
    <span className={styles.book3d} aria-hidden>
      <svg viewBox="0 0 12 24" className={`${styles.half} ${styles.leftHalf}`}>
        <path className={styles.cover} d={COVER_LEFT} />
        <path className={styles.block} d={LEFT} />
      </svg>
      <svg viewBox="12 0 12 24" className={`${styles.half} ${styles.rightHalf}`}>
        <path className={styles.cover} d={COVER_RIGHT} />
        <path className={styles.block} d={RIGHT} />
      </svg>
    </span>
  );
}

export function WritingLockup({ label = "LoreBook" }: { label?: string }) {
  return (
    <span className={styles.lockup} role="img" aria-label={label}>
      <span className={styles.mark}>
        <OpeningBook />
      </span>
      <svg className={styles.words} viewBox="0 0 300 132" aria-hidden>
        <text x="150" y="92" textAnchor="middle" className={styles.lore}>
          LORE
        </text>
        <text x="150" y="124" textAnchor="middle" className={styles.bookWord}>
          BOOK
        </text>
      </svg>
    </span>
  );
}
