"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DRAFT_SIZES, draftLimit, draftSeconds } from "@/lib/live/plans";
import styles from "./live.module.css";

export interface CourseOption {
  id: string;
  name: string;
  documents: number;
  stations: string[];
}

export function NewLiveForm({ courses, initialCourseId }: { courses: CourseOption[]; initialCourseId?: string }) {
  const router = useRouter();
  const [courseId, setCourseId] = useState(
    courses.find((c) => c.id === initialCourseId)?.id ?? courses.find((c) => c.documents > 0)?.id ?? courses[0].id,
  );
  const [topics, setTopics] = useState<string[]>([]);
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const course = courses.find((c) => c.id === courseId)!;
  const sizes = DRAFT_SIZES.filter((n) => n <= draftLimit());

  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const t = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [busy]);

  function toggle(topic: string) {
    setTopics((t) => (t.includes(topic) ? t.filter((x) => x !== topic) : t.length >= 6 ? t : [...t, topic]));
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId, topics, count }),
      });
      const json = (await res.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (!res.ok || !json?.id) throw new Error(json?.error ?? `Couldn't draft the quiz (HTTP ${res.status}).`);
      router.push(`/live/${json.id}/edit`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't draft the quiz.");
      setBusy(false);
    }
  }

  return (
    <div className={styles.card}>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>Course</span>
        <select
          className={styles.select}
          value={courseId}
          onChange={(e) => {
            setCourseId(e.target.value);
            setTopics([]);
          }}
          disabled={busy}
        >
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} {c.documents === 0 ? "(no sources yet)" : ""}
            </option>
          ))}
        </select>
      </label>

      {course.stations.length > 0 && (
        <fieldset className={styles.field}>
          <legend className={styles.fieldLabel}>Topics (optional, from the Line map)</legend>
          <div className={styles.chips}>
            {course.stations.map((s) => (
              <button
                key={s}
                type="button"
                className={styles.chip}
                aria-pressed={topics.includes(s)}
                onClick={() => toggle(s)}
                disabled={busy}
              >
                {s}
              </button>
            ))}
          </div>
          <p className={styles.hint}>Leave all off for questions across the whole course.</p>
        </fieldset>
      )}

      <fieldset className={styles.field}>
        <legend className={styles.fieldLabel}>How many questions?</legend>
        <div className={styles.chips}>
          {sizes.map((n) => (
            <button
              key={n}
              type="button"
              className={styles.chip}
              aria-pressed={count === n}
              onClick={() => setCount(n)}
              disabled={busy}
            >
              {n}
            </button>
          ))}
        </div>
        <p className={styles.hint}>
          About {draftSeconds(count)} seconds to draft. You can add, remove or edit questions after.
        </p>
      </fieldset>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <div className={styles.actions}>
        <Button size="lg" onClick={create} disabled={busy || course.documents === 0}>
          <Sparkles />
          {busy ? `Drafting ${count} questions… ${elapsed}s` : `Draft ${count} questions`}
        </Button>
        {course.documents === 0 && <span className={styles.hint}>Add sources to this course first.</span>}
      </div>
    </div>
  );
}
