import Link from "next/link";
import type { Metadata } from "next";
import styles from "@/components/errors/ErrorPage.module.css";

export const metadata: Metadata = {
  title: "Page not found · LoreBook",
};

export default function NotFound() {
  return (
    <main className={`${styles.page} ${styles.full}`}>
      <div className={styles.card}>
        <p className={styles.eyebrow}>Page 404</p>
        <hr className={styles.rule} />
        <h1 className={styles.title}>This page isn&apos;t in the book</h1>
        <p className={styles.body}>
          The link may be old, or the page may have been removed. If someone shared it with you, ask
          them for a fresh link.
        </p>
        <div className={styles.actions}>
          <Link href="/library" className={styles.primary}>
            Go to your library
          </Link>
          <Link href="/" className={styles.secondary}>
            Home page
          </Link>
        </div>
      </div>
    </main>
  );
}
