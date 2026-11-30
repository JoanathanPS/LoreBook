"use client";

import { useEffect } from "react";
import Link from "next/link";
import styles from "@/components/errors/ErrorPage.module.css";

/**
 * Catches errors thrown while rendering a page inside the app shell.
 * Shows a calm message and a retry; the details go to the console only.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[app] page error:", error);
  }, [error]);

  return (
    <main className={styles.page}>
      <div className={styles.card} role="alert">
        <p className={styles.eyebrow}>A torn page</p>
        <hr className={styles.rule} />
        <h1 className={styles.title}>This page didn&apos;t load</h1>
        <p className={styles.body}>
          Something went wrong on our side while putting this page together. Your notes and progress
          are safe. Try again, or head back to your library.
        </p>
        {error.digest ? <p className={styles.ref}>Reference: {error.digest}</p> : null}
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={() => reset()}>
            Try again
          </button>
          <Link href="/library" className={styles.secondary}>
            Back to library
          </Link>
        </div>
      </div>
    </main>
  );
}
