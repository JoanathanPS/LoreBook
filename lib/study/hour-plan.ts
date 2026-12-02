/**
 * Hour-level plan: turns the day-level timetable (which topics on which day)
 * into timed study sessions that fit the hours a student said they have.
 * Also builds the cram path for the final 24 hours before an exam.
 *
 * Pure functions with type-only imports, so the check script can run this
 * file directly with `node --experimental-strip-types`.
 */
import type { ISODate } from "./exam-plan";
import type { Stop, TimetableDay } from "./timetable";

export interface Availability {
  weekdayMinutes: number;
  weekendMinutes: number;
  /** "HH:MM" local time the study block starts. */
  weekdayStart: string;
  weekendStart: string;
  sessionMinutes: number;
  breakMinutes: number;
  blockedDates: ISODate[];
}

export const DEFAULT_AVAILABILITY: Availability = {
  weekdayMinutes: 120,
  weekendMinutes: 240,
  weekdayStart: "18:00",
  weekendStart: "10:00",
  sessionMinutes: 45,
  breakMinutes: 10,
  blockedDates: [],
};

export interface PlannedSession {
  /** Stable id for this session on this day (used to tick it off). */
  key: string;
  start: string;
  minutes: number;
  stop: Stop;
  /** An extra slot for a weak topic, added because the day had spare time. */
  extra: boolean;
  /** Moved here from an earlier day that was blocked or full. */
  carried: boolean;
}

export interface HourDay {
  date: ISODate;
  blocked: boolean;
  budgetMinutes: number;
  plannedMinutes: number;
  sessions: PlannedSession[];
  exams: Array<{ courseId: string; courseName: string; time: string | null }>;
}

export interface HourPlanInput {
  days: TimetableDay[];
  availability: Availability;
  /** courseId → exam start "HH:MM" (null = time not set). */
  examTimes?: Record<string, string | null>;
  /** conceptId → urgency, so spare slots go to the weakest likely topics. */
  priorities?: Record<string, number>;
  /** Stops the student skipped earlier and hasn't done since: today's first job. */
  carried?: Stop[];
  /** Every upcoming topic, most urgent first, to fill spare time ("get ahead"). */
  fallback?: Array<{ stop: Extract<Stop, { kind: "concept" }>; examDate: ISODate }>;
}

const DAY_END = 23 * 60 + 30;
const EXAM_DAY_MAX = 90;
const EXAM_BUFFER = 30;

export function toMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return 0;
  return Math.min(24 * 60 - 1, Number(m[1]) * 60 + Number(m[2]));
}

export function fromMinutes(total: number): string {
  const t = Math.max(0, Math.min(24 * 60 - 1, Math.round(total)));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

export function isWeekend(date: ISODate): boolean {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 || d === 6;
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function stopId(s: Stop): string {
  if (s.kind === "concept") return `c:${s.conceptId}`;
  if (s.kind === "flashcards") return `f:${s.deckId}`;
  return `e:${s.courseId}`;
}

export function sessionKey(date: ISODate, s: Stop, extra = false): string {
  return `${date}|${s.courseId}|${stopId(s)}${extra ? "|x" : ""}`;
}

function stopMinutes(s: Stop, session: number): number {
  if (s.kind === "flashcards") return Math.max(10, Math.min(session, Math.ceil(s.count * 0.75 / 5) * 5));
  return session;
}

export function buildHourPlan(input: HourPlanInput): HourDay[] {
  const a = input.availability;
  const session = Math.max(15, a.sessionMinutes);
  const gap = Math.max(0, a.breakMinutes);
  const blocked = new Set(a.blockedDates);
  const priorities = input.priorities ?? {};

  let carry: Stop[] = [...(input.carried ?? [])];

  return input.days.map((day) => {
    const exams = day.exams.map((e) => ({ ...e, time: input.examTimes?.[e.courseId] ?? null }));
    const weekend = isWeekend(day.date);

    if (blocked.has(day.date)) {
      carry = mergeStops(carry, day.stops.filter((s) => s.kind === "concept"));
      return { date: day.date, blocked: true, budgetMinutes: 0, plannedMinutes: 0, sessions: [], exams };
    }

    let budget = weekend ? a.weekendMinutes : a.weekdayMinutes;
    let start = toMinutes(weekend ? a.weekendStart : a.weekdayStart);

    // Exam day: a short warm-up that ends half an hour before the first exam.
    const timed = exams.map((e) => (e.time ? toMinutes(e.time) : null)).filter((t): t is number => t != null);
    if (exams.length) {
      budget = Math.min(budget, EXAM_DAY_MAX);
      const first = timed.length ? Math.min(...timed) : 9 * 60;
      const end = first - EXAM_BUFFER;
      start = Math.max(6 * 60, end - budget);
      budget = Math.max(0, end - start);
    }
    budget = Math.max(0, Math.min(budget, DAY_END - start));

    const queue: Array<{ stop: Stop; carried: boolean }> = [
      ...carry.map((stop) => ({ stop, carried: true })),
      ...day.stops.filter((s) => !carry.some((c) => stopId(c) === stopId(s) && c.courseId === s.courseId)).map((stop) => ({ stop, carried: false })),
    ];
    carry = [];

    const sessions: PlannedSession[] = [];
    let used = 0;
    let clock = start;
    const place = (stop: Stop, carried: boolean, extra: boolean): boolean => {
      const minutes = stopMinutes(stop, session);
      const cost = (sessions.length ? gap : 0) + minutes;
      if (used + cost > budget) return false;
      if (sessions.length) clock += gap;
      sessions.push({ key: sessionKey(day.date, stop, extra), start: fromMinutes(clock), minutes, stop, extra, carried });
      clock += minutes;
      used += cost;
      return true;
    };

    for (const item of queue) {
      if (!place(item.stop, item.carried, false) && item.stop.kind === "concept") carry.push(item.stop);
    }

    // Spare time: first get ahead on the most urgent topics not already on
    // today's list (from courses whose exam is still to come), then, only if
    // time is still left, a second slot for the day's weakest topic. Never
    // the same topic twice in a row.
    const onDay = new Set(sessions.map((s) => `${s.stop.courseId}|${stopId(s.stop)}`));
    const ahead = (input.fallback ?? []).filter(
      (f) => f.examDate >= day.date && !onDay.has(`${f.stop.courseId}|${stopId(f.stop)}`) && !carry.some((c) => stopId(c) === stopId(f.stop)),
    );
    for (const f of ahead) {
      if (!place({ ...f.stop, stage: "review" }, false, true)) break;
    }
    const concepts = queue
      .map((q) => q.stop)
      .filter((s): s is Extract<Stop, { kind: "concept" }> => s.kind === "concept" && !carry.includes(s))
      .sort((x, y) => (priorities[y.conceptId] ?? 0) - (priorities[x.conceptId] ?? 0));
    for (const stop of concepts) {
      if (sessions.at(-1)?.stop.kind === "concept" && stopId(sessions.at(-1)!.stop) === stopId(stop)) continue;
      if (!place({ ...stop, stage: "review" }, false, true)) break;
    }

    const plannedMinutes = sessions.reduce((t, s) => t + s.minutes, 0);
    return { date: day.date, blocked: false, budgetMinutes: budget, plannedMinutes, sessions, exams };
  });
}

function mergeStops(into: Stop[], add: Stop[]): Stop[] {
  const out = [...into];
  for (const s of add) if (!out.some((o) => stopId(o) === stopId(s) && o.courseId === s.courseId)) out.push(s);
  return out;
}

/* ------------------------------------------------------------------ cram */

export interface CramTopic {
  conceptId: string;
  name: string;
  likelihood: number;
  readiness: number | null;
  keyQuestions: string[];
}

export type CramStep =
  | { kind: "topic"; minutes: number; topic: CramTopic }
  | { kind: "cheatsheet"; minutes: number }
  | { kind: "mock"; minutes: number }
  | { kind: "flashcards"; minutes: number }
  | { kind: "sleep"; at: string; note: string };

export interface CramPlan {
  minutesAvailable: number;
  steps: CramStep[];
  skipped: number;
}

export interface CramInput {
  topics: CramTopic[];
  /** Study minutes the student has (manual "I have N hours", or until the exam). */
  minutes: number;
  hasFlashcards: boolean;
  /** Minutes from now until the exam, if known: adds a sleep reminder when it's tomorrow morning. */
  minutesToExam?: number | null;
  /** Local "now" in minutes since midnight, for the sleep time. */
  nowMinutes?: number;
}

const TOPIC_MIN = 25;
const CHEAT_MIN = 20;
const MOCK_MIN = 30;
const CARDS_MIN = 15;

/**
 * Final-hours path: weak topics that are most likely to come up first, then a
 * one-page cheat sheet, one timed mock section and a last flashcard pass.
 */
export function buildCramPlan(input: CramInput): CramPlan {
  let left = Math.max(0, Math.round(input.minutes));
  const total = left;
  const steps: CramStep[] = [];

  const fixed: CramStep[] = [];
  if (left >= 60) fixed.push({ kind: "cheatsheet", minutes: CHEAT_MIN });
  if (left >= 120) fixed.push({ kind: "mock", minutes: MOCK_MIN });
  if (input.hasFlashcards && left >= 45) fixed.push({ kind: "flashcards", minutes: CARDS_MIN });
  left -= fixed.reduce((t, s) => t + ("minutes" in s ? s.minutes : 0), 0);

  const ranked = [...input.topics]
    .filter((t) => (t.readiness ?? 0.35) < 0.85)
    .sort((x, y) => y.likelihood * (1 - (y.readiness ?? 0.35)) - x.likelihood * (1 - (x.readiness ?? 0.35)));
  const fit = Math.max(left >= 15 ? 1 : 0, Math.floor(left / TOPIC_MIN));
  const chosen = ranked.slice(0, fit);
  for (const topic of chosen) steps.push({ kind: "topic", minutes: Math.min(TOPIC_MIN, Math.max(15, left)), topic });

  // Cheat sheet after the topics (it summarises them), mock next, cards last.
  steps.push(...fixed);

  if (input.minutesToExam != null && input.nowMinutes != null && input.minutesToExam > 6 * 60) {
    const examAt = input.nowMinutes + input.minutesToExam;
    // Aim for 7 hours of sleep, never later than 1 a.m.
    const bed = Math.min(examAt - 8 * 60, 25 * 60);
    if (bed > input.nowMinutes) {
      steps.push({ kind: "sleep", at: fromMinutes(bed % (24 * 60)), note: "Sleep beats one more hour of revision. Memory sets overnight." });
    }
  }

  return { minutesAvailable: total, steps, skipped: Math.max(0, ranked.length - chosen.length) };
}

/** Exam start as a Date in the runtime's local zone. A missing time counts as 9 a.m. */
export function examStart(examDate: ISODate, examTime: string | null): Date {
  const [y, m, d] = examDate.split("-").map(Number);
  const mins = toMinutes(examTime ?? "09:00");
  return new Date(y, m - 1, d, Math.floor(mins / 60), mins % 60);
}

/* ---------------------------------------------------------- weekly summary */

export interface LoggedSession {
  conceptId: string | null;
  label: string;
  day: ISODate;
  minutes: number;
  outcome: "good" | "ok" | "hard" | "skipped";
  masteryBefore: number | null;
  masteryAfter: number | null;
}

export interface WeekSummary {
  sessionsDone: number;
  sessionsSkipped: number;
  minutes: number;
  /** Average mastery change (percentage points) across topics worked on. */
  masteryChange: number | null;
  nowReady: string[];
  stillHard: string[];
}

/** "What improved" over the sessions given (the caller passes the last 7 days). */
export function summariseWeek(sessions: LoggedSession[], masteryNow: Record<string, number>): WeekSummary {
  const done = sessions.filter((s) => s.outcome !== "skipped");
  const first = new Map<string, { before: number; label: string }>();
  const last = new Map<string, LoggedSession>();
  for (const s of [...done].sort((x, y) => (x.day < y.day ? -1 : 1))) {
    if (!s.conceptId) continue;
    if (!first.has(s.conceptId) && s.masteryBefore != null) first.set(s.conceptId, { before: s.masteryBefore, label: s.label });
    last.set(s.conceptId, s);
  }

  const deltas: number[] = [];
  const nowReady: string[] = [];
  for (const [id, { before, label }] of first) {
    const now = masteryNow[id] ?? last.get(id)?.masteryAfter ?? before;
    deltas.push(now - before);
    if (before < 0.8 && now >= 0.8) nowReady.push(label);
  }
  const stillHard = [...last.values()].filter((s) => s.outcome === "hard").map((s) => s.label);

  return {
    sessionsDone: done.length,
    sessionsSkipped: sessions.length - done.length,
    minutes: done.reduce((t, s) => t + s.minutes, 0),
    masteryChange: deltas.length ? Math.round((deltas.reduce((t, d) => t + d, 0) / deltas.length) * 100) : null,
    nowReady,
    stillHard,
  };
}
