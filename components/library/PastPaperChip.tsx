"use client";

import { useOptimistic, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setExamPaper } from "@/lib/actions/documents";
import styles from "./PastPaperChip.module.css";

/**
 * "Past paper · used for forecast" on a source. Ingest sets it from the
 * layout; the uploader taps to switch it off. A paper detection missed goes
 * in through the course's "Past papers" slot instead, so ordinary sources
 * carry no extra control. Everyone else just sees the label.
 */
export function PastPaperChip({
  documentId,
  isExamPaper,
  canEdit,
}: {
  documentId: string;
  isExamPaper: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [on, setOn] = useOptimistic(isExamPaper);

  if (!isExamPaper && !on) return null;
  if (!canEdit) {
    return on ? <span className={styles.chip} data-on="true">Past paper · used for forecast</span> : null;
  }

  function toggle() {
    const next = !on;
    startTransition(async () => {
      setOn(next);
      const res = await setExamPaper(documentId, next);
      if (!res.error) router.refresh();
    });
  }

  return (
    <button
      type="button"
      className={styles.chip}
      data-on={on}
      aria-pressed={on}
      disabled={pending}
      onClick={toggle}
      title="Counted as a past exam paper. Tap if it isn't one."
    >
      {on ? "Past paper · used for forecast" : "Moving to sources…"}
    </button>
  );
}
