"use client";

import { useOptimistic, useState, useTransition } from "react";
import { setDocumentShared } from "@/lib/actions/lore";
import styles from "@/components/library/PastPaperChip.module.css";

/** Uploader-only: share a source with the course's lore (same code, same college), or take it back. */
export function ShareToLoreButton({ documentId, shared }: { documentId: string; shared: boolean }) {
  const [on, setOn] = useOptimistic(shared);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={styles.chip}
      data-on={on}
      aria-pressed={on}
      disabled={pending}
      title={error ?? (on ? "Shared with your batch in The Lore. Tap to stop sharing." : "Share with your batch in The Lore")}
      onClick={() =>
        start(async () => {
          const next = !on;
          setOn(next);
          const res = await setDocumentShared(documentId, next);
          setError(res.error ?? null);
        })
      }
    >
      {error ? "Can't share yet" : on ? "In the Lore" : "Share to Lore"}
    </button>
  );
}
