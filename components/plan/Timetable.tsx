"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { BookOpen, CalendarPlus, Download, GraduationCap, Layers, Target, Zap } from "lucide-react";
import type { Stop } from "@/lib/study/timetable";
import { daysBetween, localISODate } from "@/lib/study/exam-plan";
import { composeHourPlan, loggedOutcome } from "@/lib/study/compose-plan";
import { examStart, formatDuration, summariseWeek, type PlannedSession } from "@/lib/study/hour-plan";
import type { PlanCourse, PlanData } from "@/lib/study/plan-data";
import { courseLineVar } from "@/lib/course-color";
import { getCalendarToken, logSession, setExamDate, setExamTime } from "@/app/(app)/plan/actions";
import { CramPanel, ExamMarks, HoursEditor, WeekSummaryCard } from "./PlanPanels";
import styles from "./Timetable.module.css";

const STAGE = { learn: "Learn", review: "Review", final: "Final review" } as const;

function dayLabel(date: string, today: string): string {
  const n = daysBetween(today, date);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
}

export function sessionText(s: Stop, extra = false): string {
  if (s.kind === "concept") return `${extra ? "Practice" : STAGE[s.stage]}: ${s.name}`;
  if (s.kind === "flashcards") return `${s.count} ${s.count === 1 ? "card" : "cards"} in ${s.deckTitle}${s.overdue ? " (overdue)" : ""}`;
  return "Exam";
}

function stopHref(s: Stop, extra = false): string {
  if (s.kind === "flashcards") return `/study/flashcards/${s.deckId}`;
  if (s.kind === "concept") {
    const learn = s.stage === "learn" && !extra;
    const q = learn ? `Teach me ${s.name} from my course material.` : `Quiz me on ${s.name}.`;
    return `/chat/${s.courseId}?q=${encodeURIComponent(q)}${learn ? "" : "&tutor=1"}`;
  }
  return `/map/${s.courseId}`;
}

export function Timetable({ data }: { data: PlanData }) {
  // "Today" and "now" are the student's own, so this is computed in the browser.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const today = now ? localISODate(now) : null;

  const days = useMemo(
    () => (today ? composeHourPlan(data, today, (iso) => localISODate(new Date(iso))) : []),
    [data, today],
  );

  const { courses } = data;
  const upcoming = courses
    .filter((c) => c.examDate && today && daysBetween(today, c.examDate) >= 0)
    .sort((a, b) => (a.examDate! < b.examDate! ? -1 : 1));

  // Final-hours mode switches on by itself under 24 hours to an exam.
  const cramAuto = now
    ? upcoming.find((c) => {
        const ms = examStart(c.examDate!, c.examTime).getTime() - now.getTime();
        return ms > 0 && ms <= 24 * 3_600_000;
      })
    : undefined;
  const [manualCram, setManualCram] = useState<{ courseId: string; hours: number } | null>(null);
  const cramCourse = manualCram ? courses.find((c) => c.id === manualCram.courseId) : cramAuto;

  const needMarks = courses.filter((c) => c.examDate && today && daysBetween(today, c.examDate) < 0 && !c.result);
  const week = useMemo(
    () => (today ? summariseWeek(data.sessions.filter((s) => daysBetween(s.day, today) < 7), {}) : null),
    [data.sessions, today],
  );

  const todayPlan = days[0];

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>Timetable</h1>
        <p className={styles.sub}>
          {todayPlan && todayPlan.plannedMinutes > 0 ? (
            <>
              Today: <strong>{formatDuration(todayPlan.plannedMinutes)}</strong> planned across {todayPlan.sessions.length}{" "}
              {todayPlan.sessions.length === 1 ? "session" : "sessions"}.
            </>
          ) : (
            "One plan for all your exams, hour by hour. Closest exam and weakest topics get the most time."
          )}
        </p>
        {upcoming.length > 0 && <CalendarExport />}
      </header>

      {now && cramCourse && (
        <CramPanel
          course={cramCourse}
          now={now}
          hours={manualCram?.hours ?? null}
          hasFlashcards={cramCourse.dueCards.length > 0}
          onClose={manualCram ? () => setManualCram(null) : undefined}
        />
      )}

      {needMarks.map((c) => (
        <ExamMarks key={c.id} course={c} />
      ))}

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
              <ExamRow
                key={c.id}
                course={c}
                today={today}
                onCram={(hours) => setManualCram({ courseId: c.id, hours })}
              />
            ))}
          </ul>
        )}
      </section>

      {today && upcoming.length > 0 && todayPlan && (
        <>
          <section aria-labelledby="today" className={styles.section}>
            <h2 id="today" className={styles.h2}>
              Today&rsquo;s route
            </h2>
            {todayPlan.blocked ? (
              <p className={styles.muted}>You blocked today off. Topics moved to tomorrow.</p>
            ) : todayPlan.sessions.length === 0 ? (
              <p className={styles.muted}>Nothing scheduled today. Rest, or get ahead on the line map.</p>
            ) : (
              <ol className={styles.route}>
                {todayPlan.sessions.map((s) => (
                  <SessionRow key={s.key} session={s} day={today} logged={loggedOutcome(data.sessions, today, s.stop)} />
                ))}
              </ol>
            )}
          </section>

          <section aria-labelledby="week" className={styles.section}>
            <h2 id="week" className={styles.h2}>
              The week ahead
            </h2>
            <ol className={styles.calendar}>
              {days.slice(0, 7).map((d) => (
                <li key={d.date} className={styles.calDay} data-exam={d.exams.length > 0} data-blocked={d.blocked}>
                  <span className={styles.dayLabel}>
                    {dayLabel(d.date, today)}
                    <span className={styles.dayHours}>{d.blocked ? "Off" : formatDuration(d.plannedMinutes)}</span>
                  </span>
                  {d.exams.map((e) => (
                    <span key={e.courseId} className={styles.examFlag}>
                      <Target size={12} /> {e.time ?? ""} {e.courseName}
                    </span>
                  ))}
                  <ul className={styles.slots}>
                    {d.sessions.map((s) => (
                      <li key={s.key} className={styles.slot} style={{ "--line": courseLineVar(s.stop.courseId) } as React.CSSProperties}>
                        <span className={styles.slotTime}>{s.start}</span>
                        <span className={styles.slotName} title={s.stop.kind === "concept" ? s.stop.name : undefined}>{s.stop.kind === "concept" ? s.stop.name : s.stop.kind === "flashcards" ? "Flashcards" : "Exam"}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}

      {week && week.sessionsDone + week.sessionsSkipped > 0 && <WeekSummaryCard summary={week} />}

      {today && upcoming.length === 0 && courses.length > 0 && (
        <p className={styles.callout}>Set an exam date above and the timetable fills in.</p>
      )}

      {courses.length > 0 && <HoursEditor initial={data.availability} />}
    </div>
  );
}

function SessionRow({ session, day, logged }: { session: PlannedSession; day: string; logged: string | null }) {
  const s = session.stop;
  const [state, setState] = useState<string | null>(logged);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function log(outcome: "good" | "ok" | "hard" | "skipped") {
    setError(null);
    setState(outcome);
    start(async () => {
      const res = await logSession({
        courseId: s.courseId,
        conceptId: s.kind === "concept" ? s.conceptId : null,
        label: s.kind === "concept" ? s.name : s.kind === "flashcards" ? `cards:${s.deckId}` : "exam",
        day,
        minutes: session.minutes,
        outcome,
      });
      if (res.error) {
        setError(res.error);
        setState(logged);
      }
    });
  }

  return (
    <li style={{ "--line": courseLineVar(s.courseId) } as React.CSSProperties} data-done={state != null}>
      <div className={styles.stopWrap}>
        <Link href={stopHref(s, session.extra)} className={styles.stop}>
          <span className={styles.stopDot} aria-hidden />
          <span className={styles.stopTime}>
            {session.start}
            <span>{session.minutes}m</span>
          </span>
          <span className={styles.stopIcon} aria-hidden>
            {s.kind === "flashcards" ? <Layers size={16} /> : s.kind === "concept" && s.stage === "learn" ? <BookOpen size={16} /> : <GraduationCap size={16} />}
          </span>
          <span className={styles.stopText}>
            <strong>{sessionText(s, session.extra)}</strong>
            <span>
              {s.courseName}
              {session.carried ? " · carried over" : ""}
            </span>
          </span>
        </Link>
        <div className={styles.outcome} role="group" aria-label="How did it go?">
          {state ? (
            <span className={styles.logged}>
              {state === "skipped" ? "Skipped, moves to tomorrow" : state === "good" ? "Done, went well" : state === "ok" ? "Done" : "Done, needs more"}
            </span>
          ) : (
            <>
              <span className={styles.muted}>How did it go?</span>
              <button type="button" disabled={pending} onClick={() => log("good")}>Good</button>
              <button type="button" disabled={pending} onClick={() => log("ok")}>OK</button>
              <button type="button" disabled={pending} onClick={() => log("hard")}>Hard</button>
              <button type="button" disabled={pending} onClick={() => log("skipped")} className={styles.skip}>Skip</button>
            </>
          )}
          {error && <span className={styles.error}>{error}</span>}
        </div>
      </div>
    </li>
  );
}

function CalendarExport() {
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState(false);

  function subscribe() {
    start(async () => {
      const res = await getCalendarToken(Intl.DateTimeFormat().resolvedOptions().timeZone);
      if (!res.token) return setError(res.error);
      setLink(`${window.location.origin}/api/plan/ics?token=${res.token}`);
    });
  }

  const webcal = link?.replace(/^https?:/, "webcal:");
  return (
    <div className={styles.export}>
      <a href="/api/plan/ics" className={styles.exportBtn} download>
        <Download size={15} /> Download .ics
      </a>
      {!link ? (
        <button type="button" className={styles.exportBtn} onClick={subscribe} disabled={pending}>
          <CalendarPlus size={15} /> Sync to Google Calendar
        </button>
      ) : (
        <>
          <a
            className={styles.exportBtn}
            href={`https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal!)}`}
            target="_blank"
            rel="noreferrer"
          >
            <CalendarPlus size={15} /> Open Google Calendar
          </a>
          <a className={styles.exportBtn} href={webcal}>
            Apple / Outlook
          </a>
          <button
            type="button"
            className={styles.exportBtn}
            onClick={() => {
              void navigator.clipboard.writeText(link);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy feed link"}
          </button>
          <span className={styles.muted}>Private link: it updates every few hours. Don&rsquo;t share it.</span>
        </>
      )}
      {error && <span className={styles.error}>{error}</span>}
    </div>
  );
}

function ExamRow({ course, today, onCram }: { course: PlanCourse; today: string | null; onCram: (hours: number) => void }) {
  const [value, setValue] = useState(course.examDate ?? "");
  const [time, setTime] = useState(course.examTime ?? "");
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
  function saveTime(next: string) {
    setTime(next);
    setError(null);
    start(async () => {
      const res = await setExamTime(course.id, next);
      if (res.error) setError(res.error);
    });
  }

  return (
    <li className={styles.exam} style={{ "--line": courseLineVar(course.id) } as React.CSSProperties}>
      <span className={styles.examBar} aria-hidden />
      <span className={styles.examName}>
        {course.name}
        {!course.hasMap ? (
          <Link href={`/map/${course.id}`} className={styles.warn}>
            Draw its line map to plan topics
          </Link>
        ) : (
          days !== null &&
          days >= 0 && (
            <label className={styles.cramPick}>
              <Zap size={12} aria-hidden /> Short on time?
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) onCram(Number(e.target.value));
                  e.target.value = "";
                }}
                aria-label={`Cram plan for ${course.name}`}
              >
                <option value="">Cram plan for</option>
                {[1, 2, 3, 4, 6, 8].map((h) => (
                  <option key={h} value={h}>
                    {h} {h === 1 ? "hour" : "hours"}
                  </option>
                ))}
              </select>
            </label>
          )
        )}
      </span>
      <span className={styles.examWhen}>
        {days === null ? "No date" : days === 0 ? "Today" : days < 0 ? "Done" : `in ${days} ${days === 1 ? "day" : "days"}`}
      </span>
      {course.isOwner ? (
        <span className={styles.when}>
          <input
            type="date"
            className={styles.date}
            value={value}
            min={today ?? undefined}
            onChange={(e) => save(e.target.value)}
            aria-label={`Exam date for ${course.name}`}
            disabled={saving}
          />
          <input
            type="time"
            className={styles.date}
            value={time}
            onChange={(e) => saveTime(e.target.value)}
            aria-label={`Exam start time for ${course.name}`}
            disabled={saving || !value}
          />
        </span>
      ) : (
        <span className={styles.muted}>
          {course.examDate ?? "Set by the owner"} {course.examTime ?? ""}
        </span>
      )}
      {error && <span className={styles.error}>{error}</span>}
    </li>
  );
}
