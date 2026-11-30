"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { courseLineVar } from "@/lib/course-color";
import styles from "./AccuracyTrend.module.css";

export interface QuizAttemptPoint {
  id: string;
  score: number; // 0–1
  takenAt: string;
  quizId: string;
  title: string;
  courseId: string | null;
  courseName: string;
}

const W = 560;
const H = 220;
const PAD = { top: 16, right: 16, bottom: 28, left: 40 };
const DAYS = 30;
const DAY_MS = 86_400_000;
/** Below this many attempts a chart says less than a sentence does. */
const MIN_FOR_CHART = 3;

function pct(score: number): string {
  return `${Math.round(score * 100)}%`;
}

function shortDate(t: number): string {
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/**
 * Quiz scores over the last 30 days on a real date axis, one line per course
 * in that course's color. Hover or focus a point for the quiz and score.
 */
export function AccuracyTrend({ attempts }: { attempts: QuizAttemptPoint[] }) {
  const [active, setActive] = useState<string | null>(null);

  const { series, recent, end, start } = useMemo(() => {
    const endT = Date.now();
    const startT = endT - DAYS * DAY_MS;
    const inRange = attempts
      .map((a) => ({ ...a, t: new Date(a.takenAt).getTime() }))
      .filter((a) => a.t >= startT && Number.isFinite(a.score))
      .sort((a, b) => a.t - b.t);
    const byCourse = new Map<string, typeof inRange>();
    for (const a of inRange) {
      const key = a.courseId ?? "none";
      byCourse.set(key, [...(byCourse.get(key) ?? []), a]);
    }
    return { series: [...byCourse.entries()], recent: inRange, end: endT, start: startT };
  }, [attempts]);

  if (recent.length < MIN_FOR_CHART) {
    const avg = recent.length ? recent.reduce((s, a) => s + a.score, 0) / recent.length : null;
    return (
      <div className={styles.summary}>
        {avg === null ? (
          <p className={styles.summaryText}>No quizzes in the last 30 days.</p>
        ) : (
          <p className={styles.summaryText}>
            <strong className={styles.big}>{pct(avg)}</strong> average over {recent.length}{" "}
            {recent.length === 1 ? "quiz" : "quizzes"}. Take {MIN_FOR_CHART - recent.length} more to see a trend.
          </p>
        )}
        <Link href="/library" className={styles.cta}>
          Take a quiz
        </Link>
      </div>
    );
  }

  const x = (t: number) => PAD.left + ((t - start) / (end - start)) * (W - PAD.left - PAD.right);
  const y = (s: number) => PAD.top + (1 - s) * (H - PAD.top - PAD.bottom);
  const ticks = [0, 0.5, 0.8, 1];
  const dateTicks = [start, start + (end - start) / 2, end];
  const activePoint = recent.find((a) => a.id === active) ?? null;

  return (
    <div className={styles.wrap}>
      <svg viewBox={`0 0 ${W} ${H}`} className={styles.svg} role="img" aria-label="Quiz scores over the last 30 days">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className={t === 0.8 ? styles.goal : styles.grid} />
            <text x={PAD.left - 8} y={y(t)} className={styles.yLabel} dominantBaseline="middle" textAnchor="end">
              {pct(t)}
            </text>
          </g>
        ))}
        {dateTicks.map((t, i) => (
          <text
            key={t}
            x={x(t)}
            y={H - 8}
            className={styles.xLabel}
            textAnchor={i === 0 ? "start" : i === dateTicks.length - 1 ? "end" : "middle"}
          >
            {i === dateTicks.length - 1 ? "Today" : shortDate(t)}
          </text>
        ))}

        {series.map(([courseId, pts]) => {
          const color = courseId === "none" ? "var(--muted-foreground)" : courseLineVar(courseId);
          const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.score).toFixed(1)}`).join(" ");
          return (
            <g key={courseId} style={{ color }}>
              {pts.length > 1 && <path d={d} className={styles.line} />}
              {pts.map((p) => (
                <circle
                  key={p.id}
                  cx={x(p.t)}
                  cy={y(p.score)}
                  r={active === p.id ? 6 : 4.5}
                  className={styles.dot}
                  tabIndex={0}
                  aria-label={`${p.title}, ${p.courseName}, ${shortDate(p.t)}: ${pct(p.score)}`}
                  onMouseEnter={() => setActive(p.id)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(p.id)}
                  onBlur={() => setActive(null)}
                />
              ))}
            </g>
          );
        })}
      </svg>

      <div className={styles.foot}>
        {activePoint ? (
          <p className={styles.detail}>
            <span className={styles.swatch} style={{ background: activePoint.courseId ? courseLineVar(activePoint.courseId) : undefined }} />
            <strong>{pct(activePoint.score)}</strong> on {activePoint.title} · {activePoint.courseName} ·{" "}
            {shortDate(new Date(activePoint.takenAt).getTime())}
          </p>
        ) : (
          <ul className={styles.legend}>
            {series.map(([courseId, pts]) => (
              <li key={courseId}>
                <span className={styles.swatch} style={{ background: courseId === "none" ? undefined : courseLineVar(courseId) }} />
                {pts[0].courseName}
                <span className={styles.muted}> {pct(pts.reduce((s, p) => s + p.score, 0) / pts.length)} avg</span>
              </li>
            ))}
            <li className={styles.muted}>Dashed line: 80% goal</li>
          </ul>
        )}
      </div>
    </div>
  );
}
