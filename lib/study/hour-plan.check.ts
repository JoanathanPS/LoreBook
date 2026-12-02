/**
 * Assertions for the hour-level planner.
 * Run: node --experimental-strip-types lib/study/hour-plan.check.ts
 */
import assert from "node:assert/strict";
import { buildCramPlan, buildHourPlan, DEFAULT_AVAILABILITY, summariseWeek, toMinutes } from "./hour-plan.ts";
import type { Stop, TimetableDay } from "./timetable.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const concept = (id: string, courseId = "c1"): Extract<Stop, { kind: "concept" }> => ({
  kind: "concept",
  conceptId: id,
  name: `Topic ${id}`,
  stage: "review",
  session: 1,
  totalSessions: 2,
  courseId,
  courseName: "Course",
});

// 2026-12-07 is a Monday.
const days = (stops: Stop[][], exams: TimetableDay["exams"][] = []): TimetableDay[] =>
  stops.map((s, i) => ({ date: `2026-12-${String(7 + i).padStart(2, "0")}`, stops: s, exams: exams[i] ?? [] }));

check("sessions fit the weekday budget and start at the set time", () => {
  const plan = buildHourPlan({ days: days([[concept("a"), concept("b"), concept("c")]]), availability: DEFAULT_AVAILABILITY });
  const d = plan[0];
  // 120 min with 45 + 10: two sessions fit (45 + 10 + 45 = 100).
  assert.equal(d.sessions.length, 2);
  assert.equal(d.sessions[0].start, "18:00");
  assert.equal(d.sessions[1].start, "18:55");
  assert.ok(d.plannedMinutes <= d.budgetMinutes);
});

check("topics that don't fit roll to the next day, first", () => {
  const plan = buildHourPlan({ days: days([[concept("a"), concept("b"), concept("c")], [concept("d")]]), availability: DEFAULT_AVAILABILITY });
  const next = plan[1].sessions;
  assert.equal(next[0].stop.kind === "concept" && next[0].stop.conceptId, "c");
  assert.equal(next[0].carried, true);
});

check("blocked days get nothing and pass their topics on", () => {
  const plan = buildHourPlan({
    days: days([[concept("a")], [concept("b")]]),
    availability: { ...DEFAULT_AVAILABILITY, blockedDates: ["2026-12-07"] },
  });
  assert.equal(plan[0].blocked, true);
  assert.equal(plan[0].sessions.length, 0);
  assert.deepEqual(
    plan[1].sessions.filter((s) => !s.extra).map((s) => s.stop.kind === "concept" && s.stop.conceptId),
    ["a", "b"],
  );
});

check("spare time goes to the weakest topic as an extra slot", () => {
  const plan = buildHourPlan({
    days: days([[concept("b"), concept("a")]]),
    availability: { ...DEFAULT_AVAILABILITY, weekdayMinutes: 180 },
    priorities: { a: 0.2, b: 0.9 },
  });
  const extra = plan[0].sessions.filter((s) => s.extra);
  assert.equal(extra.length, 1);
  assert.equal(extra[0].stop.kind === "concept" && extra[0].stop.conceptId, "b");
});

check("exam day: short warm-up ending 30 min before the exam", () => {
  const plan = buildHourPlan({
    days: days([[concept("a")]], [[{ courseId: "c1", courseName: "Course" }]]),
    availability: DEFAULT_AVAILABILITY,
    examTimes: { c1: "10:00" },
  });
  const s = plan[0].sessions[0];
  assert.ok(toMinutes(s.start) + s.minutes <= toMinutes("09:30"));
  assert.equal(plan[0].exams[0].time, "10:00");
});

check("cram plan: likely weak topics first, then cheat sheet, mock, sleep", () => {
  const cram = buildCramPlan({
    topics: [
      { conceptId: "a", name: "A", likelihood: 0.9, readiness: 0.2, keyQuestions: [] },
      { conceptId: "b", name: "B", likelihood: 0.3, readiness: 0.2, keyQuestions: [] },
      { conceptId: "c", name: "C", likelihood: 0.9, readiness: 0.95, keyQuestions: [] },
    ],
    minutes: 360,
    hasFlashcards: true,
    minutesToExam: 14 * 60,
    nowMinutes: 19 * 60,
  });
  const kinds = cram.steps.map((s) => s.kind);
  assert.equal(cram.steps[0].kind === "topic" && cram.steps[0].topic.conceptId, "a");
  assert.ok(!cram.steps.some((s) => s.kind === "topic" && s.topic.conceptId === "c"), "ready topic skipped");
  assert.ok(kinds.includes("cheatsheet") && kinds.includes("mock") && kinds.includes("sleep"));
  const sleep = cram.steps.find((s) => s.kind === "sleep");
  assert.equal(sleep && sleep.kind === "sleep" && sleep.at, "01:00");
});

check("tiny cram window still gives one topic", () => {
  const cram = buildCramPlan({
    topics: [{ conceptId: "a", name: "A", likelihood: 0.5, readiness: null, keyQuestions: [] }],
    minutes: 20,
    hasFlashcards: false,
  });
  assert.equal(cram.steps.length, 1);
});

check("week summary: mastery change and topics that became ready", () => {
  const s = summariseWeek(
    [
      { conceptId: "a", label: "A", day: "2026-12-01", minutes: 45, outcome: "ok", masteryBefore: 0.5, masteryAfter: 0.6 },
      { conceptId: "a", label: "A", day: "2026-12-03", minutes: 45, outcome: "good", masteryBefore: 0.6, masteryAfter: 0.85 },
      { conceptId: "b", label: "B", day: "2026-12-02", minutes: 45, outcome: "hard", masteryBefore: 0.4, masteryAfter: 0.3 },
      { conceptId: "b", label: "B", day: "2026-12-04", minutes: 0, outcome: "skipped", masteryBefore: null, masteryAfter: null },
    ],
    { a: 0.85, b: 0.3 },
  );
  assert.equal(s.sessionsDone, 3);
  assert.equal(s.sessionsSkipped, 1);
  assert.ok(s.masteryChange === 12 || s.masteryChange === 13); // (+35 - 10) / 2 = 12.5
  assert.deepEqual(s.nowReady, ["A"]);
  assert.deepEqual(s.stillHard, ["B"]);
});

check("a light day fills up with the next most urgent topics, no back-to-back repeats", () => {
  const plan = buildHourPlan({
    days: days([[concept("a")]]),
    availability: { ...DEFAULT_AVAILABILITY, weekdayMinutes: 180 },
    fallback: [
      { stop: concept("a"), examDate: "2026-12-20" },
      { stop: concept("x"), examDate: "2026-12-20" },
      { stop: concept("y"), examDate: "2026-12-01" }, // exam already over
    ],
  });
  const ids = plan[0].sessions.map((s) => s.stop.kind === "concept" && s.stop.conceptId);
  assert.deepEqual(ids, ["a", "x", "a"]);
});

console.log(`\n${passed} checks passed`);
