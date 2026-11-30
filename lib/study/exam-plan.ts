/**
 * Exam-week mode scheduling. Pure functions only (no imports) so the check
 * script can run this file directly with `node --experimental-strip-types`.
 *
 * Dates are calendar days as "YYYY-MM-DD" strings in the student's local
 * time zone; the arithmetic is done on UTC midnights so DST never shifts a day.
 */

export type ISODate = string;

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Days-before-exam at which a concept is revisited. Gaps shrink toward the
 * exam (… 12, 7, 4, 2, 1), the usual spaced-retrieval shape for a fixed
 * deadline: early sessions build the memory, late ones keep it fresh.
 */
export const REVIEW_OFFSETS = [1, 2, 4, 7, 12, 20, 30] as const;

export const DEFAULT_MAX_CONCEPT_TASKS_PER_DAY = 4;
export const DEFAULT_MAX_CONCEPTS = 12;

function toDayNumber(date: ISODate): number {
  const m = ISO_DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date "${date}", expected YYYY-MM-DD`);
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const back = new Date(ms);
  if (back.getUTCMonth() !== Number(m[2]) - 1 || back.getUTCDate() !== Number(m[3])) {
    throw new Error(`Invalid date "${date}"`);
  }
  return Math.round(ms / DAY_MS);
}

function fromDayNumber(day: number): ISODate {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function isISODate(value: string): boolean {
  try {
    toDayNumber(value);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: ISODate, days: number): ISODate {
  return fromDayNumber(toDayNumber(date) + days);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: ISODate, to: ISODate): number {
  return toDayNumber(to) - toDayNumber(from);
}

/** A Date's calendar day in the runtime's local time zone. */
export function localISODate(d: Date = new Date()): ISODate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface PlanConcept {
  conceptId: string;
  name: string;
  /** Higher is more urgent (predictor: frequency × (1 − mastery)). */
  priority: number;
  /** 0..1 */
  mastery: number;
}

export interface DueCard {
  deckId: string;
  deckTitle: string;
  /** Local calendar day the card falls due under SM-2. */
  dueDate: ISODate;
}

export type ConceptStage = "learn" | "review" | "final";

export type PlanTask =
  | {
      kind: "concept";
      conceptId: string;
      name: string;
      stage: ConceptStage;
      /** 1-based position of this session among the concept's sessions. */
      session: number;
      totalSessions: number;
    }
  | { kind: "flashcards"; deckId: string; deckTitle: string; count: number; overdue: boolean }
  | { kind: "exam" };

export interface PlanDay {
  date: ISODate;
  daysUntilExam: number;
  tasks: PlanTask[];
}

export interface ExamPlan {
  status: "past" | "ok";
  days: PlanDay[];
  /** Concepts that got at least one session. */
  scheduledConceptIds: string[];
  /** Concepts left out because the days before the exam were full. */
  droppedConceptIds: string[];
}

export interface ExamPlanInput {
  today: ISODate;
  examDate: ISODate;
  concepts: PlanConcept[];
  dueCards?: DueCard[];
  maxConceptTasksPerDay?: number;
  maxConcepts?: number;
}

/** Weaker and higher-ranked concepts get more sessions. */
export function sessionsFor(concept: PlanConcept, rank: number): number {
  const base = concept.mastery < 0.4 ? 4 : concept.mastery < 0.7 ? 3 : 2;
  return base + (rank < 3 ? 1 : 0);
}

/** Search order around a target day: d, d-1, d+1, d-2, d+2, … */
function* nearby(target: number, radius: number): Generator<number> {
  yield target;
  for (let r = 1; r <= radius; r++) {
    yield target - r;
    yield target + r;
  }
}

export function buildExamPlan(input: ExamPlanInput): ExamPlan {
  const totalDays = daysBetween(input.today, input.examDate);
  if (totalDays < 0) {
    return { status: "past", days: [], scheduledConceptIds: [], droppedConceptIds: [] };
  }

  const perDay = Math.max(1, input.maxConceptTasksPerDay ?? DEFAULT_MAX_CONCEPT_TASKS_PER_DAY);
  const maxConcepts = Math.max(0, input.maxConcepts ?? DEFAULT_MAX_CONCEPTS);

  const tasksByDay: PlanTask[][] = Array.from({ length: totalDays + 1 }, () => []);
  const conceptLoad = new Array<number>(totalDays + 1).fill(0);

  const ranked = [...input.concepts].sort((a, b) => b.priority - a.priority);
  const candidates = ranked.slice(0, maxConcepts);
  const droppedConceptIds = ranked.slice(maxConcepts).map((c) => c.conceptId);
  const scheduledConceptIds: string[] = [];

  // Concept work happens on study days [0, lastStudyDay]. Exam day itself is
  // left free unless the exam is today, in which case today is all there is.
  const lastStudyDay = totalDays === 0 ? 0 : totalDays - 1;
  const offsets = REVIEW_OFFSETS.filter((o) => totalDays - o >= 0 || totalDays === 0);

  candidates.forEach((concept, rank) => {
    const wanted = Math.min(sessionsFor(concept, rank), Math.max(1, offsets.length));
    // Closest-to-exam offsets first, so the final review is placed before
    // the earlier ones compete for space.
    const targets =
      totalDays === 0 ? [0] : offsets.slice(0, wanted).map((o) => totalDays - o);

    const placed: number[] = [];
    for (const target of targets) {
      for (const day of nearby(target, 3)) {
        if (day < 0 || day > lastStudyDay) continue;
        if (placed.includes(day) || conceptLoad[day] >= perDay) continue;
        placed.push(day);
        conceptLoad[day] += 1;
        break;
      }
    }

    if (placed.length === 0) {
      droppedConceptIds.push(concept.conceptId);
      return;
    }

    scheduledConceptIds.push(concept.conceptId);
    placed.sort((a, b) => a - b);
    placed.forEach((day, i) => {
      const isLast = i === placed.length - 1;
      const stage: ConceptStage =
        i === 0 && concept.mastery < 0.7 && placed.length > 1
          ? "learn"
          : isLast && placed.length > 1
            ? "final"
            : "review";
      tasksByDay[day].push({
        kind: "concept",
        conceptId: concept.conceptId,
        name: concept.name,
        stage,
        session: i + 1,
        totalSessions: placed.length,
      });
    });
  });

  // SM-2 due cards: overdue ones are today's job; anything due on exam day is
  // pulled to the day before; anything due after the exam is out of scope.
  const deckCounts = new Map<string, { day: number; deckId: string; deckTitle: string; count: number; overdue: boolean }>();
  for (const card of input.dueCards ?? []) {
    let day = daysBetween(input.today, card.dueDate);
    const overdue = day < 0;
    if (day > totalDays) continue;
    if (day < 0) day = 0;
    if (day === totalDays && totalDays > 0) day = totalDays - 1;
    const key = `${day}:${card.deckId}`;
    const entry = deckCounts.get(key);
    if (entry) {
      entry.count += 1;
      entry.overdue = entry.overdue || overdue;
    } else {
      deckCounts.set(key, { day, deckId: card.deckId, deckTitle: card.deckTitle, count: 1, overdue });
    }
  }
  for (const { day, deckId, deckTitle, count, overdue } of deckCounts.values()) {
    tasksByDay[day].push({ kind: "flashcards", deckId, deckTitle, count, overdue });
  }

  tasksByDay[totalDays].push({ kind: "exam" });

  return {
    status: "ok",
    days: tasksByDay.map((tasks, i) => ({
      date: addDays(input.today, i),
      daysUntilExam: totalDays - i,
      tasks,
    })),
    scheduledConceptIds,
    droppedConceptIds,
  };
}
