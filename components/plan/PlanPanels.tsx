"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { FileText, GraduationCap, Layers, Moon, Timer, TrendingUp, X, Zap } from "lucide-react";
import { buildCramPlan, examStart, formatDuration, type Availability, type WeekSummary } from "@/lib/study/hour-plan";
import type { PlanCourse } from "@/lib/study/plan-data";
import { saveAvailability, saveExamResult } from "@/app/(app)/plan/actions";
import styles from "./Timetable.module.css";

/* -------------------------------------------------------------- cram mode */

export function CramPanel({
  course,
  now,
  hours,
  hasFlashcards,
  onClose,
}: {
  course: PlanCourse;
  now: Date;
  hours: number | null;
  hasFlashcards: boolean;
  onClose?: () => void;
}) {
  const exam = course.examDate ? examStart(course.examDate, course.examTime) : null;
  const toExam = exam ? Math.max(0, Math.round((exam.getTime() - now.getTime()) / 60_000)) : null;
  // Auto mode: time until the exam, less a night's sleep if there is one in between.
  const auto = toExam == null ? 120 : toExam > 10 * 60 ? toExam - 8 * 60 - 60 : Math.max(0, toExam - 30);
  const minutes = hours ? hours * 60 : Math.min(auto, 8 * 60);
  const plan = buildCramPlan({
    topics: course.topics,
    minutes,
    hasFlashcards,
    minutesToExam: toExam,
    nowMinutes: now.getHours() * 60 + now.getMinutes(),
  });
  const deck = course.dueCards[0]?.deckId;
  const topicNames = plan.steps.flatMap((s) => (s.kind === "topic" ? [s.topic.name] : []));

  return (
    <section className={styles.cram} aria-labelledby="cram">
      <div className={styles.cramHead}>
        <h2 id="cram" className={styles.h2}>
          <Zap size={16} aria-hidden /> {hours ? `${hours}-hour plan` : "Final hours"}: {course.name}
        </h2>
        {onClose && (
          <button type="button" className={styles.iconBtn} onClick={onClose} aria-label="Close cram plan">
            <X size={16} />
          </button>
        )}
      </div>
      <p className={styles.muted}>
        {toExam != null && !hours ? `Exam in ${formatDuration(toExam)}. ` : ""}
        {formatDuration(plan.minutesAvailable)} of study: the topics most likely to come up that you&rsquo;re weakest on, in order.
        {plan.skipped > 0 ? ` ${plan.skipped} lower-odds ${plan.skipped === 1 ? "topic is" : "topics are"} left out on purpose.` : ""}
      </p>
      <ol className={styles.cramSteps}>
        {plan.steps.map((s, i) => {
          if (s.kind === "topic") {
            const q = s.topic.keyQuestions[0];
            return (
              <li key={i}>
                <Link
                  className={styles.cramStep}
                  href={`/chat/${course.id}?q=${encodeURIComponent(q ? `Quiz me fast on ${s.topic.name}. Start with: ${q}` : `Quiz me fast on ${s.topic.name}.`)}&tutor=1`}
                >
                  <GraduationCap size={16} aria-hidden />
                  <span>
                    <strong>{s.topic.name}</strong> · {s.minutes}m
                    <small>{Math.round(s.topic.likelihood * 100)}% likely · {s.topic.readiness == null ? "not checked yet" : `${Math.round(s.topic.readiness * 100)}% ready`}</small>
                  </span>
                </Link>
              </li>
            );
          }
          if (s.kind === "cheatsheet")
            return (
              <li key={i}>
                <Link
                  className={styles.cramStep}
                  href={`/chat/${course.id}?q=${encodeURIComponent(`Make me a one-page cheat sheet: formulas, definitions and key points for ${topicNames.join(", ") || "this course"}.`)}`}
                >
                  <FileText size={16} aria-hidden />
                  <span>
                    <strong>One-page cheat sheet</strong> · {s.minutes}m<small>Formulas and definitions for the topics above</small>
                  </span>
                </Link>
              </li>
            );
          if (s.kind === "mock")
            return (
              <li key={i}>
                <Link className={styles.cramStep} href={`/forecast/${course.id}`}>
                  <Timer size={16} aria-hidden />
                  <span>
                    <strong>One timed mock section</strong> · {s.minutes}m<small>Write it under exam time, then get it marked</small>
                  </span>
                </Link>
              </li>
            );
          if (s.kind === "flashcards")
            return (
              <li key={i}>
                <Link className={styles.cramStep} href={deck ? `/study/flashcards/${deck}` : `/course/${course.id}`}>
                  <Layers size={16} aria-hidden />
                  <span>
                    <strong>Last flashcard pass</strong> · {s.minutes}m<small>Only the cards due now</small>
                  </span>
                </Link>
              </li>
            );
          return (
            <li key={i} className={styles.cramStep} data-sleep>
              <Moon size={16} aria-hidden />
              <span>
                <strong>Sleep by {s.at}</strong>
                <small>{s.note}</small>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/* ---------------------------------------------------------- after the exam */

export function ExamMarks({ course }: { course: PlanCourse }) {
  const [marks, setMarks] = useState("");
  const [outOf, setOutOf] = useState("");
  const [felt, setFelt] = useState<"easy" | "ok" | "hard" | null>(null);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  if (done) return null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await saveExamResult({
        courseId: course.id,
        examDate: course.examDate!,
        marks: marks === "" ? null : Number(marks),
        outOf: outOf === "" ? null : Number(outOf),
        felt,
        notes,
      });
      if (res.error) setError(res.error);
      else setDone(true);
    });
  }

  return (
    <form className={styles.marks} onSubmit={submit}>
      <h2 className={styles.h2}>How did {course.name} go?</h2>
      <p className={styles.muted}>Your marks teach LoreBook how this examiner marks, so next semester&rsquo;s forecast is sharper.</p>
      <div className={styles.marksRow}>
        <label>
          Marks
          <input className={styles.date} type="number" min={0} step="0.5" value={marks} onChange={(e) => setMarks(e.target.value)} />
        </label>
        <label>
          Out of
          <input className={styles.date} type="number" min={1} step="1" value={outOf} onChange={(e) => setOutOf(e.target.value)} />
        </label>
        <span className={styles.pills} role="group" aria-label="How it felt">
          {(["easy", "ok", "hard"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={felt === f} onClick={() => setFelt(f)}>
              {f === "ok" ? "OK" : f[0].toUpperCase() + f.slice(1)}
            </button>
          ))}
        </span>
      </div>
      <textarea
        className={styles.notes}
        placeholder="What came up? Anything that surprised you? (optional)"
        maxLength={1000}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      <div className={styles.marksRow}>
        <button type="submit" className={styles.primary} disabled={pending}>
          Save
        </button>
        {error && <span className={styles.error}>{error}</span>}
      </div>
    </form>
  );
}

/* -------------------------------------------------------------- your hours */

const HOUR_CHOICES = [0, 30, 60, 90, 120, 150, 180, 240, 300, 360, 480];

export function HoursEditor({ initial }: { initial: Availability }) {
  const [a, setA] = useState<Availability>(initial);
  const [blockDate, setBlockDate] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof Availability>(k: K, v: Availability[K]) => {
    setA((prev) => ({ ...prev, [k]: v }));
    setStatus(null);
  };

  function save() {
    start(async () => {
      const res = await saveAvailability(a, Intl.DateTimeFormat().resolvedOptions().timeZone);
      setStatus(res.error ?? "Saved. Your plan is rebuilt.");
    });
  }

  return (
    <details className={styles.hours}>
      <summary>
        <h2 className={styles.h2}>Your study hours</h2>
        <span className={styles.muted}>
          Weekdays {formatDuration(a.weekdayMinutes)} from {a.weekdayStart} · weekends {formatDuration(a.weekendMinutes)} from {a.weekendStart}
        </span>
      </summary>
      <div className={styles.hoursGrid}>
        <label>
          Weekdays
          <select className={styles.date} value={a.weekdayMinutes} onChange={(e) => set("weekdayMinutes", Number(e.target.value))}>
            {HOUR_CHOICES.map((m) => (
              <option key={m} value={m}>
                {m ? formatDuration(m) : "None"}
              </option>
            ))}
          </select>
        </label>
        <label>
          from
          <input className={styles.date} type="time" value={a.weekdayStart} onChange={(e) => set("weekdayStart", e.target.value)} />
        </label>
        <label>
          Weekends
          <select className={styles.date} value={a.weekendMinutes} onChange={(e) => set("weekendMinutes", Number(e.target.value))}>
            {HOUR_CHOICES.map((m) => (
              <option key={m} value={m}>
                {m ? formatDuration(m) : "None"}
              </option>
            ))}
          </select>
        </label>
        <label>
          from
          <input className={styles.date} type="time" value={a.weekendStart} onChange={(e) => set("weekendStart", e.target.value)} />
        </label>
        <label>
          Session
          <select className={styles.date} value={a.sessionMinutes} onChange={(e) => set("sessionMinutes", Number(e.target.value))}>
            {[25, 30, 45, 50, 60, 90].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </label>
        <label>
          Break
          <select className={styles.date} value={a.breakMinutes} onChange={(e) => set("breakMinutes", Number(e.target.value))}>
            {[5, 10, 15, 20].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={styles.blocked}>
        <span>Busy days (no study):</span>
        {a.blockedDates.map((d) => (
          <button key={d} type="button" className={styles.chip} onClick={() => set("blockedDates", a.blockedDates.filter((x) => x !== d))} aria-label={`Unblock ${d}`}>
            {new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" })} <X size={12} />
          </button>
        ))}
        <input className={styles.date} type="date" value={blockDate} onChange={(e) => setBlockDate(e.target.value)} aria-label="Pick a busy day" />
        <button
          type="button"
          className={styles.exportBtn}
          disabled={!blockDate}
          onClick={() => {
            if (blockDate && !a.blockedDates.includes(blockDate)) set("blockedDates", [...a.blockedDates, blockDate].sort());
            setBlockDate("");
          }}
        >
          Block day
        </button>
      </div>
      <div className={styles.marksRow}>
        <button type="button" className={styles.primary} onClick={save} disabled={pending}>
          Save hours
        </button>
        {status && <span className={styles.muted} role="status">{status}</span>}
      </div>
    </details>
  );
}

/* ------------------------------------------------------- what improved */

export function WeekSummaryCard({ summary }: { summary: WeekSummary }) {
  return (
    <section className={styles.section} aria-labelledby="improved">
      <h2 id="improved" className={`${styles.h2} ${styles.h2Icon}`}>
        <TrendingUp size={16} aria-hidden /> This week
      </h2>
      <div className={styles.summary}>
        <div>
          <strong>{summary.sessionsDone}</strong>
          <span>sessions done</span>
        </div>
        <div>
          <strong>{formatDuration(summary.minutes)}</strong>
          <span>studied</span>
        </div>
        <div>
          <strong>{summary.masteryChange == null ? "–" : `${summary.masteryChange > 0 ? "+" : ""}${summary.masteryChange}%`}</strong>
          <span>mastery on topics you worked</span>
        </div>
      </div>
      {summary.nowReady.length > 0 && <p className={styles.muted}>Moved to ready: {summary.nowReady.join(", ")}.</p>}
      {summary.stillHard.length > 0 && <p className={styles.muted}>Getting extra slots: {summary.stillHard.join(", ")}.</p>}
      {summary.sessionsSkipped > 0 && (
        <p className={styles.muted}>
          {summary.sessionsSkipped} skipped {summary.sessionsSkipped === 1 ? "session was" : "sessions were"} moved forward.
        </p>
      )}
    </section>
  );
}
