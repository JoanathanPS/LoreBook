import { buildExamPlan, daysBetween, addDays, type DueCard, type ISODate, type PlanConcept, type PlanTask } from "./exam-plan";

/**
 * One timetable across every course: each course is scheduled with the same
 * spaced-review maths as before (buildExamPlan), then the days are merged and
 * capped so a student never gets more than MAX_STOPS topics in a day. When a
 * day overflows, the course whose exam is nearest keeps its stops.
 *
 * Pure (no I/O), so it runs in the browser with the student's own "today".
 */

export const MAX_STOPS = 5;
const PER_COURSE_PER_DAY = 3;

export interface TimetableCourse {
  id: string;
  name: string;
  examDate: ISODate | null;
  concepts: PlanConcept[];
  dueCards: DueCard[];
}

export type Stop = PlanTask & { courseId: string; courseName: string };

export interface TimetableDay {
  date: ISODate;
  stops: Stop[];
  exams: Array<{ courseId: string; courseName: string }>;
}

export function buildTimetable(today: ISODate, courses: TimetableCourse[], horizon = 14): TimetableDay[] {
  const days: TimetableDay[] = Array.from({ length: horizon }, (_, i) => ({
    date: addDays(today, i),
    stops: [],
    exams: [],
  }));

  const dated = courses.filter((c) => c.examDate && daysBetween(today, c.examDate) >= 0);
  // Nearest exam first, so it wins any contested day.
  dated.sort((a, b) => daysBetween(today, a.examDate!) - daysBetween(today, b.examDate!));

  for (const course of dated) {
    const plan = buildExamPlan({
      today,
      examDate: course.examDate!,
      concepts: course.concepts,
      dueCards: course.dueCards,
      maxConceptTasksPerDay: PER_COURSE_PER_DAY,
    });
    plan.days.forEach((d, i) => {
      if (i >= horizon) return;
      for (const task of d.tasks) {
        if (task.kind === "exam") {
          days[i].exams.push({ courseId: course.id, courseName: course.name });
          continue;
        }
        const topics = days[i].stops.filter((s) => s.kind === "concept").length;
        if (task.kind === "concept" && topics >= MAX_STOPS) continue;
        days[i].stops.push({ ...task, courseId: course.id, courseName: course.name });
      }
    });
  }

  // Courses without an exam date still get their overdue cards today.
  for (const course of courses.filter((c) => !c.examDate)) {
    const overdue = course.dueCards.filter((c) => daysBetween(today, c.dueDate) <= 0);
    const byDeck = new Map<string, { title: string; count: number; overdue: boolean }>();
    for (const c of overdue) {
      const e = byDeck.get(c.deckId) ?? { title: c.deckTitle, count: 0, overdue: false };
      e.count += 1;
      e.overdue = e.overdue || daysBetween(today, c.dueDate) < 0;
      byDeck.set(c.deckId, e);
    }
    for (const [deckId, e] of byDeck) {
      days[0].stops.push({
        kind: "flashcards",
        deckId,
        deckTitle: e.title,
        count: e.count,
        overdue: e.overdue,
        courseId: course.id,
        courseName: course.name,
      });
    }
  }

  return days;
}
