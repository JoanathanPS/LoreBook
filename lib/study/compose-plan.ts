import { buildTimetable, type Stop } from "./timetable";
import { buildHourPlan, type HourDay } from "./hour-plan";
import { carriedConceptIds, type PlanData } from "./plan-data";
import type { ISODate } from "./exam-plan";

/**
 * Day-level timetable → hour-level plan, with skipped topics rolled forward.
 * Shared by the /plan page (in the browser, student's own "today") and the
 * calendar feed (on the server, in the student's saved time zone).
 */
export function composeHourPlan(
  data: Pick<PlanData, "courses" | "availability" | "sessions">,
  today: ISODate,
  toLocalDate: (iso: string) => ISODate,
  horizon = 14,
): HourDay[] {
  const days = buildTimetable(
    today,
    data.courses.map((c) => ({
      id: c.id,
      name: c.name,
      examDate: c.examDate,
      concepts: c.concepts,
      dueCards: c.dueCards.map((d) => ({ deckId: d.deckId, deckTitle: d.deckTitle, dueDate: toLocalDate(d.dueAt) })),
    })),
    horizon,
  );

  const priorities: Record<string, number> = {};
  const byConcept = new Map<string, { courseId: string; courseName: string; name: string }>();
  for (const c of data.courses) {
    for (const p of c.concepts) {
      priorities[p.conceptId] = p.priority;
      byConcept.set(p.conceptId, { courseId: c.id, courseName: c.name, name: p.name });
    }
  }

  const carried: Stop[] = carriedConceptIds(data.sessions)
    .filter((s) => byConcept.has(s.conceptId))
    .filter((s) => (data.sessions.findLast((x) => x.conceptId === s.conceptId)?.day ?? today) < today)
    .map((s) => {
      const info = byConcept.get(s.conceptId)!;
      return {
        kind: "concept",
        conceptId: s.conceptId,
        name: info.name,
        stage: "review",
        session: 1,
        totalSessions: 1,
        courseId: info.courseId,
        courseName: info.courseName,
      };
    });

  const fallback = data.courses
    .filter((c) => c.examDate && c.examDate >= today)
    .flatMap((c) =>
      c.concepts.map((p) => ({
        priority: p.priority,
        examDate: c.examDate!,
        stop: {
          kind: "concept" as const,
          conceptId: p.conceptId,
          name: p.name,
          stage: "review" as const,
          session: 1,
          totalSessions: 1,
          courseId: c.id,
          courseName: c.name,
        },
      })),
    )
    .sort((a, b) => b.priority - a.priority);

  const examTimes = Object.fromEntries(data.courses.map((c) => [c.id, c.examTime]));
  return buildHourPlan({ days, availability: data.availability, examTimes, priorities, carried, fallback });
}

/** Has the student already logged this session (done or skipped) on that day? */
export function loggedOutcome(
  sessions: PlanData["sessions"],
  day: ISODate,
  stop: Stop,
): PlanData["sessions"][number]["outcome"] | null {
  const match = sessions.findLast(
    (s) =>
      s.day === day &&
      s.courseId === stop.courseId &&
      (stop.kind === "concept" ? s.conceptId === stop.conceptId : stop.kind === "flashcards" ? s.label === `cards:${stop.deckId}` : false),
  );
  return match?.outcome ?? null;
}

/** Calendar day of an instant in an IANA time zone. */
export function dateInZone(d: Date, timeZone: string): ISODate {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}
