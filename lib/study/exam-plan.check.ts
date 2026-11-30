/**
 * Assertions for the exam-week scheduler.
 * Run: node --experimental-strip-types lib/study/exam-plan.check.ts
 */
import assert from "node:assert/strict";
import {
  addDays,
  buildExamPlan,
  daysBetween,
  isISODate,
  type PlanConcept,
  type PlanTask,
} from "./exam-plan.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

type ConceptTask = Extract<PlanTask, { kind: "concept" }>;
type FlashTask = Extract<PlanTask, { kind: "flashcards" }>;

function concept(id: string, priority: number, mastery: number): PlanConcept {
  return { conceptId: id, name: `Concept ${id}`, priority, mastery };
}

function sessionDays(plan: ReturnType<typeof buildExamPlan>, conceptId: string): number[] {
  const out: number[] = [];
  plan.days.forEach((d, i) => {
    if (d.tasks.some((t) => t.kind === "concept" && t.conceptId === conceptId)) out.push(i);
  });
  return out;
}

check("date helpers cross month, year and leap-day boundaries", () => {
  assert.equal(addDays("2026-01-31", 1), "2026-02-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(daysBetween("2026-03-01", "2026-02-27"), -2);
  assert.equal(isISODate("2026-02-30"), false);
  assert.equal(isISODate("2026-11-30"), true);
});

check("an exam in the past yields no plan", () => {
  const plan = buildExamPlan({ today: "2026-11-30", examDate: "2026-11-29", concepts: [concept("a", 1, 0.2)] });
  assert.equal(plan.status, "past");
  assert.equal(plan.days.length, 0);
});

check("plan spans today through exam day, exam marker last", () => {
  const plan = buildExamPlan({ today: "2026-11-30", examDate: "2026-12-10", concepts: [concept("a", 2, 0.3)] });
  assert.equal(plan.status, "ok");
  assert.equal(plan.days.length, 11);
  assert.equal(plan.days[0].date, "2026-11-30");
  assert.equal(plan.days[10].date, "2026-12-10");
  assert.deepEqual(plan.days[10].tasks, [{ kind: "exam" }]);
  assert.equal(plan.days[0].daysUntilExam, 10);
});

check("reviews end the day before the exam and gaps tighten toward it", () => {
  const plan = buildExamPlan({ today: "2026-11-01", examDate: "2026-12-01", concepts: [concept("a", 3, 0.1)] });
  const days = sessionDays(plan, "a");
  const examIndex = plan.days.length - 1;
  assert.equal(days.at(-1), examIndex - 1, "final review is the day before");
  assert.ok(days.every((d) => d < examIndex), "nothing on or after exam day");
  const gaps = days.slice(1).map((d, i) => d - days[i]);
  for (let i = 1; i < gaps.length; i++) {
    assert.ok(gaps[i] <= gaps[i - 1], `gaps should shrink: ${gaps.join(",")}`);
  }
  const tasks = plan.days.flatMap((d) => d.tasks).filter((t): t is ConceptTask => t.kind === "concept");
  assert.equal(tasks[0].stage, "learn");
  assert.equal(tasks.at(-1)?.stage, "final");
});

check("higher-priority weak concepts get at least as many sessions", () => {
  const plan = buildExamPlan({
    today: "2026-11-01",
    examDate: "2026-12-15",
    concepts: [concept("low", 0.2, 0.9), concept("high", 3, 0.1)],
  });
  assert.ok(sessionDays(plan, "high").length > sessionDays(plan, "low").length);
});

check("per-day cap is respected and overflow concepts are reported", () => {
  const concepts = Array.from({ length: 10 }, (_, i) => concept(`c${i}`, 10 - i, 0.3));
  const plan = buildExamPlan({
    today: "2026-11-30",
    examDate: "2026-12-02",
    concepts,
    maxConceptTasksPerDay: 3,
  });
  for (const day of plan.days) {
    assert.ok(day.tasks.filter((t) => t.kind === "concept").length <= 3);
  }
  assert.equal(plan.scheduledConceptIds.length + plan.droppedConceptIds.length, 10);
  assert.ok(plan.droppedConceptIds.length > 0);
  assert.equal(plan.scheduledConceptIds[0], "c0", "most urgent concept is scheduled first");
});

check("due flashcards: overdue to today, exam-day to day before, post-exam dropped", () => {
  const plan = buildExamPlan({
    today: "2026-11-30",
    examDate: "2026-12-05",
    concepts: [],
    dueCards: [
      { deckId: "d1", deckTitle: "Deck 1", dueDate: "2026-11-20" },
      { deckId: "d1", deckTitle: "Deck 1", dueDate: "2026-11-30" },
      { deckId: "d2", deckTitle: "Deck 2", dueDate: "2026-12-05" },
      { deckId: "d2", deckTitle: "Deck 2", dueDate: "2026-12-09" },
    ],
  });
  const today = plan.days[0].tasks.filter((t): t is FlashTask => t.kind === "flashcards");
  assert.deepEqual(today, [{ kind: "flashcards", deckId: "d1", deckTitle: "Deck 1", count: 2, overdue: true }]);
  const dayBefore = plan.days[4].tasks.filter((t): t is FlashTask => t.kind === "flashcards");
  assert.equal(dayBefore.length, 1);
  assert.equal(dayBefore[0].count, 1);
  const total = plan.days.flatMap((d) => d.tasks).filter((t): t is FlashTask => t.kind === "flashcards");
  assert.equal(total.reduce((n, t) => n + t.count, 0), 3);
});

check("exam today puts a quick review and the exam on a single day", () => {
  const plan = buildExamPlan({ today: "2026-11-30", examDate: "2026-11-30", concepts: [concept("a", 1, 0.5)] });
  assert.equal(plan.days.length, 1);
  const kinds = plan.days[0].tasks.map((t) => t.kind);
  assert.deepEqual(kinds, ["concept", "exam"]);
});

console.log(`\n${passed} checks passed`);
