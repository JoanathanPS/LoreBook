"use client";

import { useEffect } from "react";
import "./globals.css";
import styles from "@/components/errors/ErrorPage.module.css";

/**
 * Last-resort boundary: replaces the root layout when it fails, so it brings
 * its own <html> and <body>. No stack trace is ever shown.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[app] root error:", error);
  }, [error]);

  return (
    <html lang="en">
      <body className="antialiased">
        <main className={`${styles.page} ${styles.full}`}>
          <div className={styles.card} role="alert">
            <p className={styles.eyebrow}>LoreBook</p>
            <hr className={styles.rule} />
            <h1 className={styles.title}>The book wouldn&apos;t open</h1>
            <p className={styles.body}>
              Something went wrong before the page could load. Nothing you saved has been lost. Try
              again in a moment.
            </p>
            {error.digest ? <p className={styles.ref}>Reference: {error.digest}</p> : null}
            <div className={styles.actions}>
              <button type="button" className={styles.primary} onClick={() => reset()}>
                Try again
              </button>
              {/* A plain anchor: the router may be what failed. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/" className={styles.secondary}>
                Go to the home page
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
