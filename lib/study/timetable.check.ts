/**
 * Assertions for the cross-course timetable builder.
 * Run: npx tsx lib/study/timetable.check.ts
 */
import assert from "node:assert/strict";
import { addDays, type DueCard, type PlanConcept } from "./exam-plan.ts";
import { buildTimetable, MAX_STOPS, type Stop, type TimetableCourse } from "./timetable.ts";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

type ConceptStop = Extract<Stop, { kind: "concept" }>;
type FlashStop = Extract<Stop, { kind: "flashcards" }>;

const TODAY = "2026-11-30";

function concept(id: string, priority: number, mastery = 0.2): PlanConcept {
  return { conceptId: id, name: `Concept ${id}`, priority, mastery };
}

function weakConcepts(prefix: string, count: number): PlanConcept[] {
  return Array.from({ length: count }, (_, i) => concept(`${prefix}-${i}`, count - i, 0.2));
}

function card(deckId: string, dueDate: string, deckTitle = `Deck ${deckId}`): DueCard {
  return { deckId, deckTitle, dueDate };
}

function course(
  id: string,
  examDate: string | null,
  concepts: PlanConcept[] = [],
  dueCards: DueCard[] = [],
  name = `Course ${id}`,
): TimetableCourse {
  return { id, name, examDate, concepts, dueCards };
}

function conceptStops(stops: Stop[]): ConceptStop[] {
  return stops.filter((s): s is ConceptStop => s.kind === "concept");
}

function flashStops(stops: Stop[]): FlashStop[] {
  return stops.filter((s): s is FlashStop => s.kind === "flashcards");
}

check("no courses yields 14 empty consecutive days by default and respects custom horizon", () => {
  const days = buildTimetable(TODAY, []);
  assert.equal(days.length, 14);
  days.forEach((d, i) => {
    assert.equal(d.date, addDays(TODAY, i));
    assert.deepEqual(d.stops, []);
    assert.deepEqual(d.exams, []);
  });

  const short = buildTimetable("2026-01-30", [], 3);
  assert.deepEqual(
    short.map((d) => d.date),
    ["2026-01-30", "2026-01-31", "2026-02-01"],
  );
  for (const d of short) {
    assert.deepEqual(d.stops, []);
    assert.deepEqual(d.exams, []);
  }
});

check("exam appears in exams on its date only, never as a stop, including today and beyond horizon", () => {
  const examDate = addDays(TODAY, 5);
  const days = buildTimetable(TODAY, [course("c1", examDate, [concept("a", 1, 0.3)], [], "Calculus")]);
  assert.equal(days.length, 14);
  assert.equal(days[5].date, examDate);
  assert.deepEqual(days[5].exams, [{ courseId: "c1", courseName: "Calculus" }]);
  days.forEach((d, i) => {
    if (i !== 5) assert.deepEqual(d.exams, []);
    assert.ok(d.stops.every((s) => s.kind !== "exam"));
  });

  const todayExam = buildTimetable(TODAY, [course("c0", TODAY, [concept("b", 1, 0.3)], [], "Algebra")]);
  assert.equal(todayExam[0].date, TODAY);
  assert.deepEqual(todayExam[0].exams, [{ courseId: "c0", courseName: "Algebra" }]);
  todayExam.forEach((d, i) => {
    if (i !== 0) assert.deepEqual(d.exams, []);
    assert.ok(d.stops.every((s) => s.kind !== "exam"));
  });

  const horizon = 5;
  const farExam = buildTimetable(
    TODAY,
    [course("c2", addDays(TODAY, 10), [concept("c", 1, 0.3)], [], "Physics")],
    horizon,
  );
  assert.equal(farExam.length, horizon);
  for (const d of farExam) {
    assert.deepEqual(d.exams, []);
    assert.ok(d.stops.every((s) => s.kind !== "exam"));
  }
});

check("two courses with exams on the same date are both listed that day", () => {
  const examDate = addDays(TODAY, 4);
  const days = buildTimetable(TODAY, [
    course("c1", examDate, [], [], "Bio"),
    course("c2", examDate, [], [], "Chem"),
  ]);
  assert.equal(days[4].date, examDate);
  const listed = [...days[4].exams].sort((a, b) => a.courseId.localeCompare(b.courseId));
  assert.deepEqual(listed, [
    { courseId: "c1", courseName: "Bio" },
    { courseId: "c2", courseName: "Chem" },
  ]);
  days.forEach((d, i) => {
    if (i !== 4) assert.deepEqual(d.exams, []);
  });
});

check("every stop carries the courseId and courseName of its owning course", () => {
  const days = buildTimetable(TODAY, [
    course(
      "bio",
      addDays(TODAY, 5),
      [concept("bio-c1", 2, 0.2), concept("bio-c2", 1, 0.3)],
      [card("bio-d1", addDays(TODAY, 2), "Bio Deck")],
      "Biology",
    ),
    course(
      "chem",
      addDays(TODAY, 6),
      [concept("chem-c1", 2, 0.2), concept("chem-c2", 1, 0.3)],
      [card("chem-d1", addDays(TODAY, 3), "Chem Deck")],
      "Chemistry",
    ),
  ]);

  const conceptOwner = new Map<string, { courseId: string; courseName: string }>([
    ["bio-c1", { courseId: "bio", courseName: "Biology" }],
    ["bio-c2", { courseId: "bio", courseName: "Biology" }],
    ["chem-c1", { courseId: "chem", courseName: "Chemistry" }],
    ["chem-c2", { courseId: "chem", courseName: "Chemistry" }],
  ]);
  const deckOwner = new Map<string, { courseId: string; courseName: string }>([
    ["bio-d1", { courseId: "bio", courseName: "Biology" }],
    ["chem-d1", { courseId: "chem", courseName: "Chemistry" }],
  ]);

  const allStops = days.flatMap((d) => d.stops);
  assert.ok(allStops.some((s) => s.kind === "concept" && s.conceptId.startsWith("bio-")));
  assert.ok(allStops.some((s) => s.kind === "concept" && s.conceptId.startsWith("chem-")));
  assert.ok(allStops.some((s) => s.kind === "flashcards" && s.deckId === "bio-d1"));
  assert.ok(allStops.some((s) => s.kind === "flashcards" && s.deckId === "chem-d1"));

  for (const s of allStops) {
    if (s.kind === "concept") {
      const owner = conceptOwner.get(s.conceptId);
      assert.ok(owner, `unknown concept ${s.conceptId}`);
      assert.equal(s.courseId, owner.courseId);
      assert.equal(s.courseName, owner.courseName);
    } else if (s.kind === "flashcards") {
      const owner = deckOwner.get(s.deckId);
      assert.ok(owner, `unknown deck ${s.deckId}`);
      assert.equal(s.courseId, owner.courseId);
      assert.equal(s.courseName, owner.courseName);
    } else {
      assert.fail("unexpected exam stop");
    }
  }
});

check("one course alone never exceeds 3 concept stops in a day and reaches 3", () => {
  const days = buildTimetable(TODAY, [course("c1", addDays(TODAY, 5), weakConcepts("a", 10))]);
  const counts = days.map((d) => conceptStops(d.stops).length);
  assert.ok(
    counts.every((n) => n <= 3),
    `expected <= 3 concept stops per day, got ${counts.join(",")}`,
  );
  assert.ok(
    counts.some((n) => n === 3),
    `expected at least one day to reach 3 concept stops, got ${counts.join(",")}`,
  );
});

check("three courses with the same exam date never exceed MAX_STOPS concept stops and reach MAX_STOPS", () => {
  const examDate = addDays(TODAY, 5);
  const days = buildTimetable(TODAY, [
    course("a", examDate, weakConcepts("a", 10)),
    course("b", examDate, weakConcepts("b", 10)),
    course("c", examDate, weakConcepts("c", 10)),
  ]);
  const counts = days.map((d) => conceptStops(d.stops).length);
  assert.ok(
    counts.every((n) => n <= MAX_STOPS),
    `expected <= ${MAX_STOPS} concept stops per day, got ${counts.join(",")}`,
  );
  assert.ok(
    counts.some((n) => n === MAX_STOPS),
    `expected at least one day to reach ${MAX_STOPS} concept stops, got ${counts.join(",")}`,
  );
});

check("nearest exam wins even when the later-exam course is passed first", () => {
  const near = course("near", addDays(TODAY, 5), weakConcepts("n", 10));
  const later = course("later", addDays(TODAY, 6), weakConcepts("l", 10));

  const nearAlone = buildTimetable(TODAY, [near]);
  const laterAlone = buildTimetable(TODAY, [later]);
  const combined = buildTimetable(TODAY, [later, near]);

  assert.ok(nearAlone.some((d) => conceptStops(d.stops).length > 0));
  combined.forEach((d, i) => {
    const nearStops = conceptStops(d.stops).filter((s) => s.courseId === "near");
    assert.deepEqual(nearStops, conceptStops(nearAlone[i].stops));
  });

  const laterLostDay = combined.some(
    (d, i) =>
      conceptStops(d.stops).filter((s) => s.courseId === "later").length <
      conceptStops(laterAlone[i].stops).length,
  );
  assert.ok(laterLostDay, "later course should have fewer concept stops than alone on at least one day");
});

check("flashcards do not count toward the MAX_STOPS concept cap", () => {
  const examDate = addDays(TODAY, 5);
  const dueDate = addDays(TODAY, 2);
  const days = buildTimetable(TODAY, [
    course("a", examDate, weakConcepts("a", 10)),
    course("b", examDate, weakConcepts("b", 10)),
    course("c", examDate, weakConcepts("c", 10), [
      card("deck-c", dueDate, "Deck C"),
      card("deck-c", dueDate, "Deck C"),
    ]),
  ]);

  assert.equal(days[2].date, dueDate);
  assert.equal(conceptStops(days[2].stops).length, MAX_STOPS);
  const cards = flashStops(days[2].stops).filter((s) => s.deckId === "deck-c");
  assert.equal(cards.length, 1);
  assert.equal(cards[0].count, 2);
  assert.equal(cards[0].overdue, false);
  assert.equal(cards[0].courseId, "c");
});

check("course without an exam date puts overdue cards on day 0 only and never schedules concepts", () => {
  const days = buildTimetable(TODAY, [
    course(
      "open",
      null,
      [concept("x1", 10, 0.1), concept("x2", 9, 0.2)],
      [
        card("d1", addDays(TODAY, -3), "Deck 1"),
        card("d1", addDays(TODAY, -1), "Deck 1"),
        card("d2", addDays(TODAY, -2), "Deck 2"),
        card("d3", addDays(TODAY, 1), "Deck 3"),
        card("d1", addDays(TODAY, 2), "Deck 1"),
      ],
    ),
  ]);

  const day0Cards = [...flashStops(days[0].stops)].sort((a, b) => a.deckId.localeCompare(b.deckId));
  assert.deepEqual(day0Cards, [
    {
      kind: "flashcards",
      deckId: "d1",
      deckTitle: "Deck 1",
      count: 2,
      overdue: true,
      courseId: "open",
      courseName: "Course open",
    },
    {
      kind: "flashcards",
      deckId: "d2",
      deckTitle: "Deck 2",
      count: 1,
      overdue: true,
      courseId: "open",
      courseName: "Course open",
    },
  ]);

  days.forEach((d, i) => {
    if (i > 0) assert.deepEqual(flashStops(d.stops), []);
    assert.deepEqual(conceptStops(d.stops), []);
    assert.deepEqual(d.exams, []);
  });
});

check("course whose exam date has passed gets no exam entry and no concept stops", () => {
  const days = buildTimetable(TODAY, [
    course(
      "old",
      addDays(TODAY, -1),
      weakConcepts("old", 5),
      [card("old-d", addDays(TODAY, -1), "Old Deck")],
    ),
  ]);

  for (const d of days) {
    assert.deepEqual(d.exams, []);
    assert.deepEqual(conceptStops(d.stops), []);
  }
});

check("input courses array is not reordered or mutated", () => {
  const courses: TimetableCourse[] = [
    course("later", addDays(TODAY, 6), weakConcepts("l", 5), [card("dl", addDays(TODAY, 2), "Deck L")]),
    course("near", addDays(TODAY, 4), weakConcepts("n", 5), [card("dn", addDays(TODAY, -1), "Deck N")]),
    course("open", null, [concept("o", 1, 0.2)], [card("do", addDays(TODAY, -2), "Deck O")]),
  ];
  const snapshot = structuredClone(courses);
  const days = buildTimetable(TODAY, courses);

  assert.ok(days.some((d) => d.stops.length > 0));
  assert.deepEqual(
    courses.map((c) => c.id),
    ["later", "near", "open"],
  );
  assert.deepEqual(courses, snapshot);
});

check("card due today is not overdue and card due yesterday is overdue", () => {
  const yesterday = addDays(TODAY, -1);

  const datedDays = buildTimetable(TODAY, [
    course("dated", addDays(TODAY, 5), [], [
      card("due-today", TODAY, "Due today"),
      card("due-yesterday", yesterday, "Due yesterday"),
    ]),
  ]);
  const datedCards = flashStops(datedDays[0].stops);
  const datedToday = datedCards.find((s) => s.deckId === "due-today");
  const datedYesterday = datedCards.find((s) => s.deckId === "due-yesterday");
  assert.ok(datedToday, "dated course should include card due today on day 0");
  assert.equal(datedToday.overdue, false, "dated course: card due today must have overdue: false");
  assert.ok(datedYesterday, "dated course should include card due yesterday on day 0");
  assert.equal(datedYesterday.overdue, true, "dated course: card due yesterday must have overdue: true");

  const undatedDays = buildTimetable(TODAY, [
    course("undated", null, [], [
      card("open-today", TODAY, "Open due today"),
      card("open-yesterday", yesterday, "Open due yesterday"),
    ]),
  ]);
  const undatedCards = flashStops(undatedDays[0].stops);
  const undatedToday = undatedCards.find((s) => s.deckId === "open-today");
  const undatedYesterday = undatedCards.find((s) => s.deckId === "open-yesterday");
  assert.ok(undatedToday, "undated course should include card due today on day 0");
  assert.equal(undatedToday.overdue, false, "undated course: card due today must have overdue: false");
  assert.ok(undatedYesterday, "undated course should include card due yesterday on day 0");
  assert.equal(undatedYesterday.overdue, true, "undated course: card due yesterday must have overdue: true");
});

console.log(`\n${passed} checks passed`);
