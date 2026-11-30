import styles from "./Logo.module.css";

/**
 * LoreBook's open-book mark and lockup, drawn instead of using the PNG logos
 * (those have a cream background baked in, which shows as a box on any other
 * surface). Colors come from the theme: the book in the brand red, the word
 * in the foreground ink.
 */
export function BrandMark({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden
      className={[styles.mark, className].filter(Boolean).join(" ")}
    >
      <path
        fill="currentColor"
        d="M12 6.2c-1.9-1.6-4.6-2.4-7.6-2.2v12.6c3-.2 5.7.6 7.6 2.2 1.9-1.6 4.6-2.4 7.6-2.2V4c-3-.2-5.7.6-7.6 2.2Z"
      />
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        d="M2.6 6.4v12c3.6-.3 6.8.5 9.4 2.3 2.6-1.8 5.8-2.6 9.4-2.3v-12"
      />
    </svg>
  );
}

/** Mark plus the stacked LORE / BOOK wordmark, scaled by font-size. */
export function Lockup({ className, label = "LoreBook" }: { className?: string; label?: string }) {
  return (
    <span className={[styles.lockup, className].filter(Boolean).join(" ")} role="img" aria-label={label}>
      <BrandMark size={0} className={styles.lockupMark} />
      <span className={styles.words} aria-hidden>
        <span className={styles.lore}>LORE</span>
        <span className={styles.book}>BOOK</span>
      </span>
    </span>
  );
}
