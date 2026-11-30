"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { BookOpen, GraduationCap, Layers, MessageSquare, Target } from "lucide-react";
import { buildTimetable, type Stop } from "@/lib/study/timetable";
import { daysBetween, localISODate, type PlanConcept } from "@/lib/study/exam-plan";
import { courseLineVar } from "@/lib/course-color";
import { setExamDate } from "@/app/(app)/plan/actions";
import styles from "./Timetable.module.css";

export interface TimetableCourseData {
  id: string;
  name: string;
  isOwner: boolean;
  examDate: string | null;
  hasMap: boolean;
  concepts: PlanConcept[];
  dueCards: Array<{ deckId: string; deckTitle: string; dueAt: string }>;
}

const STAGE = { learn: "Learn", review: "Review", final: "Final review" } as const;

function dayLabel(date: string, today: string): string {
  const n = daysBetween(today, date);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
}

function stopText(s: Stop): string {
  if (s.kind === "concept") return `${STAGE[s.stage]}: ${s.name}`;
  if (s.kind === "flashcards") return `${s.count} ${s.count === 1 ? "card" : "cards"} in ${s.deckTitle}${s.overdue ? " (overdue)" : ""}`;
  return "Exam";
}

function stopHref(s: Stop): string {
  if (s.kind === "flashcards") return `/study/flashcards/${s.deckId}`;
  if (s.kind === "concept") {
    const q = s.stage === "learn" ? `Teach me ${s.name} from my course material.` : `Quiz me on ${s.name}.`;
    return `/chat/${s.courseId}?q=${encodeURIComponent(q)}${s.stage === "learn" ? "" : "&tutor=1"}`;
  }
  return `/forecast/${s.courseId}`;
}

export function Timetable({ courses }: { courses: TimetableCourseData[] }) {
  // "Today" is the student's own calendar day, so this is computed in the browser.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localISODate()), []);

  const days = useMemo(() => {
    if (!today) return [];
    return buildTimetable(
      today,
      courses.map((c) => ({
        id: c.id,
        name: c.name,
        examDate: c.examDate,
        concepts: c.concepts,
        dueCards: c.dueCards.map((d) => ({
          deckId: d.deckId,
          deckTitle: d.deckTitle,
          dueDate: localISODate(new Date(d.dueAt)),
        })),
      })),
    );
  }, [courses, today]);

  const upcoming = courses
    .filter((c) => c.examDate && today && daysBetween(today, c.examDate) >= 0)
    .sort((a, b) => (a.examDate! < b.examDate! ? -1 : 1));
  const maxLoad = Math.max(1, ...days.slice(0, 7).map((d) => d.stops.length));
  const todayStops = days[0]?.stops ?? [];

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>Timetable</h1>
        <p className={styles.sub}>One plan for all your exams. Closest exam and weakest topics get the most stops.</p>
      </header>

      <section aria-labelledby="exams">
        <h2 id="exams" className={styles.h2}>
          Your exams
        </h2>
        {courses.length === 0 ? (
          <p className={styles.muted}>
            Add a course in <Link href="/library">the Depot</Link> first.
          </p>
        ) : (
          <ul className={styles.exams}>
            {courses.map((c) => (
              <ExamRow key={c.id} course={c} today={today} />
            ))}
          </ul>
        )}
      </section>

      {today && upcoming.length > 0 && (
        <>
          <section aria-labelledby="today" className={styles.section}>
            <h2 id="today" className={styles.h2}>
              Today&rsquo;s route
            </h2>
            {todayStops.length === 0 ? (
              <p className={styles.muted}>Nothing scheduled today. Rest, or get ahead on the forecast.</p>
            ) : (
              <ol className={styles.route}>
                {todayStops.map((s, i) => (
                  <li key={i} style={{ "--line": courseLineVar(s.courseId) } as React.CSSProperties}>
                    <Link href={stopHref(s)} className={styles.stop}>
                      <span className={styles.stopDot} aria-hidden />
                      <span className={styles.stopIcon} aria-hidden>
                        {s.kind === "flashcards" ? (
                          <Layers size={16} />
                        ) : s.kind === "concept" && s.stage === "learn" ? (
                          <BookOpen size={16} />
                        ) : (
                          <GraduationCap size={16} />
                        )}
                      </span>
                      <span className={styles.stopText}>
                        <strong>{stopText(s)}</strong>
                        <span>{s.courseName}</span>
                      </span>
                      <MessageSquare size={15} className={styles.go} aria-hidden />
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section aria-labelledby="week" className={styles.section}>
            <h2 id="week" className={styles.h2}>
              The week ahead
            </h2>
            <ol className={styles.week}>
              {days.slice(0, 7).map((d) => (
                <li key={d.date} className={styles.day} data-exam={d.exams.length > 0}>
                  <span className={styles.dayLabel}>{dayLabel(d.date, today)}</span>
                  <span className={styles.bars} aria-label={`${d.stops.length} stops`}>
                    {d.stops.slice(0, 8).map((s, k) => (
                      <span
                        key={k}
                        className={styles.bar}
                        style={{ background: courseLineVar(s.courseId), height: `${Math.max(14, 70 / maxLoad)}%` }}
                      />
                    ))}
                  </span>
                  <span className={styles.dayCount}>
                    {d.exams.length ? (
                      <span className={styles.examFlag}>
                        <Target size={12} /> {d.exams.map((e) => e.courseName).join(", ")}
                      </span>
                    ) : (
                      `${d.stops.length} ${d.stops.length === 1 ? "stop" : "stops"}`
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}

      {today && upcoming.length === 0 && courses.length > 0 && (
        <p className={styles.callout}>Set an exam date above and the timetable fills in.</p>
      )}
    </div>
  );
}

function ExamRow({ course, today }: { course: TimetableCourseData; today: string | null }) {
  const [value, setValue] = useState(course.examDate ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const days = course.examDate && today ? daysBetween(today, course.examDate) : null;

  function save(next: string) {
    setValue(next);
    setError(null);
    start(async () => {
      const res = await setExamDate(course.id, next);
      if (res.error) setError(res.error);
    });
  }

  return (
    <li className={styles.exam} style={{ "--line": courseLineVar(course.id) } as React.CSSProperties}>
      <span className={styles.examBar} aria-hidden />
      <span className={styles.examName}>
        {course.name}
        {!course.hasMap && (
          <Link href={`/map/${course.id}`} className={styles.warn}>
            Draw its line map to plan topics
          </Link>
        )}
      </span>
      <span className={styles.examWhen}>
        {days === null ? "No date" : days === 0 ? "Today" : days < 0 ? "Done" : `in ${days} ${days === 1 ? "day" : "days"}`}
      </span>
      {course.isOwner ? (
        <input
          type="date"
          className={styles.date}
          value={value}
          min={today ?? undefined}
          onChange={(e) => save(e.target.value)}
          aria-label={`Exam date for ${course.name}`}
          disabled={saving}
        />
      ) : (
        <span className={styles.muted}>{course.examDate ?? "Set by the owner"}</span>
      )}
      {error && <span className={styles.error}>{error}</span>}
    </li>
  );
}
