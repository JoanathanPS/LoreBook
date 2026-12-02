"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, ScrollText } from "lucide-react";
import type { ExaminerState } from "@/lib/study/examiner";
import styles from "./LineMap.module.css";

/**
 * "Your examiner": what LoreBook learned from this course's past papers.
 * Builds itself the first time, and again whenever a paper is added.
 */
export function ExaminerCard({ courseId, state, demo = false }: { courseId: string; state: ExaminerState; demo?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tried = useRef(false);
  const p = state.profile;

  async function build() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/courses/${courseId}/examiner`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't read the past papers.");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read the past papers.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (demo || tried.current || !state.stale) return;
    tried.current = true;
    void build();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.stale, demo]);

  if (!state.paperCount && !p) return null;

  return (
    <section className={styles.examiner} aria-labelledby="examiner">
      <div className={styles.examinerHead}>
        <h2 id="examiner">
          <ScrollText size={16} aria-hidden /> Your examiner
        </h2>
        <span className={styles.muted}>
          {busy
            ? `Reading ${state.paperCount} past ${state.paperCount === 1 ? "paper" : "papers"}…`
            : p
              ? `From ${p.paperCount} past ${p.paperCount === 1 ? "paper" : "papers"}`
              : ""}
        </span>
        {!demo && p && !busy && (
          <button type="button" className={styles.iconBtn} onClick={build} aria-label="Read the past papers again">
            <RefreshCw size={15} />
          </button>
        )}
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {!p ? (
        !busy && (
          <p className={styles.muted}>
            {state.paperCount} past {state.paperCount === 1 ? "paper" : "papers"} found.{" "}
            {!demo && (
              <button type="button" className={styles.linkBtn} onClick={build}>
                Learn this examiner&rsquo;s patterns
              </button>
            )}
          </p>
        )
      ) : (
        <>
          <p className={styles.examinerSummary}>{p.summary}</p>
          <dl className={styles.examinerFacts}>
            {p.paperFormat && (
              <div>
                <dt>Paper</dt>
                <dd>{p.paperFormat}</dd>
              </div>
            )}
            {p.phrasing && (
              <div>
                <dt>Wording</dt>
                <dd>{p.phrasing}</dd>
              </div>
            )}
            {p.styles.length > 0 && (
              <div>
                <dt>Styles</dt>
                <dd>{p.styles.map((s) => `${s.style} ${Math.round(s.share * 100)}%`).join(" · ")}</dd>
              </div>
            )}
          </dl>
          {p.markingHabits.length > 0 && (
            <>
              <h3 className={styles.panelLabel}>What gets marks</h3>
              <ul className={styles.reasons}>
                {p.markingHabits.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </>
          )}
          {p.repeats.length > 0 && (
            <>
              <h3 className={styles.panelLabel}>Asked again and again</h3>
              <ul className={styles.repeats}>
                {p.repeats.map((r) => (
                  <li key={r.question}>
                    <span>{r.question}</span>
                    <span className={styles.examTag}>×{r.times}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {state.stale && !busy && <p className={styles.muted}>A paper was added or removed since this was written.</p>}
        </>
      )}
    </section>
  );
}
