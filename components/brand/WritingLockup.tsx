import styles from "./WritingLockup.module.css";

/**
 * The hero logo, written in: "LORE" is traced in ink like a pen stroke,
 * then fills; the book opens and "BOOK" settles underneath. Pure CSS on an
 * SVG text stroke, so it runs before any JavaScript loads. The book riffles
 * its pages while the word is written, then flips one now and then (and on
 * hover). Reduced motion shows the finished lockup, pages still.
 */
const RIGHT = "M12 6.2c1.9-1.6 4.6-2.4 7.6-2.2v12.6c-3-.2-5.7.6-7.6 2.2Z";
const LEFT = "M12 6.2c-1.9-1.6-4.6-2.4-7.6-2.2v12.6c3-.2 5.7.6 7.6 2.2Z";

function FlappingBook() {
  return (
    <svg viewBox="0 0 24 24" className={styles.markSvg} aria-hidden>
      <path
        className={styles.cover}
        d="M2.6 6.4v12c3.6-.3 6.8.5 9.4 2.3 2.6-1.8 5.8-2.6 9.4-2.3v-12"
      />
      <path className={styles.block} d={LEFT} />
      <path className={styles.block} d={RIGHT} />
      {[0, 1, 2].map((i) => (
        <path key={i} className={styles.leaf} style={{ "--i": i } as React.CSSProperties} d={RIGHT} />
      ))}
    </svg>
  );
}

export function WritingLockup({ label = "LoreBook" }: { label?: string }) {
  return (
    <span className={styles.lockup} role="img" aria-label={label}>
      <span className={styles.mark}>
        <FlappingBook />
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
