"use client";

import { useActionState, useId, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { CalendarDays, Layers, MessageCircle, ListChecks, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { setExamDate, type ExamDateState } from "@/app/(app)/plan/[courseId]/actions";
import {
  buildExamPlan,
  localISODate,
  type ConceptStage,
  type PlanConcept,
  type PlanDay,
  type PlanTask,
} from "@/lib/study/exam-plan";
import styles from "./ExamPlanView.module.css";

export interface PlanDeck {
  id: string;
  title: string;
}

const STAGE_LABEL: Record<ConceptStage, string> = {
  learn: "Learn",
  review: "Review",
  final: "Final review",
};

const UPCOMING_PREVIEW_DAYS = 13;

// The student's "today" depends on their time zone, which the server can't
// know. Render a skeleton on the server and compute on the client.
const noopSubscribe = () => () => {};
function useLocalToday(): string | null {
  return useSyncExternalStore(noopSubscribe, () => localISODate(), () => null);
}

function formatDay(date: string, opts: Intl.DateTimeFormatOptions): string {
  // Noon UTC keeps the calendar day stable in every time zone.
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { ...opts, timeZone: "UTC" });
}

function TaskItem({
  task,
  courseId,
  latestQuizId,
}: {
  task: PlanTask;
  courseId: string;
  latestQuizId: string | null;
}) {
  if (task.kind === "exam") {
    return (
      <li className={styles.task} data-kind="exam">
        <Target size={16} aria-hidden="true" className={styles.taskIcon} />
        <div className={styles.taskMain}>
          <span className={styles.taskTitle}>Exam day</span>
          <span className={styles.taskMeta}>Light skim only. Sleep matters more than one more card.</span>
        </div>
      </li>
    );
  }

  if (task.kind === "flashcards") {
    return (
      <li className={styles.task} data-kind="flashcards">
        <Layers size={16} aria-hidden="true" className={styles.taskIcon} />
        <div className={styles.taskMain}>
          <span className={styles.taskTitle}>
            {task.count} flashcard{task.count === 1 ? "" : "s"} due · {task.deckTitle}
          </span>
          {task.overdue && <span className={styles.taskMeta}>Includes overdue cards</span>}
        </div>
        <div className={styles.taskLinks}>
          <Link href={`/study/flashcards/${task.deckId}`} className={styles.taskLink}>
            Review
          </Link>
        </div>
      </li>
    );
  }

  return (
    <li className={styles.task} data-kind="concept" data-stage={task.stage}>
      <ListChecks size={16} aria-hidden="true" className={styles.taskIcon} />
      <div className={styles.taskMain}>
        <span className={styles.taskTitle}>{task.name}</span>
        <span className={styles.taskMeta}>
          <span className={styles.stage} data-stage={task.stage}>
            {STAGE_LABEL[task.stage]}
          </span>
          session {task.session} of {task.totalSessions}
        </span>
      </div>
      <div className={styles.taskLinks}>
        <Link href={`/chat/${courseId}`} className={styles.taskLink} aria-label={`Ask the tutor about ${task.name}`}>
          <MessageCircle size={13} aria-hidden="true" />
          Tutor
        </Link>
        {latestQuizId && (
          <Link href={`/study/quiz/${latestQuizId}`} className={styles.taskLink} aria-label={`Take a quiz covering ${task.name}`}>
            Quiz
          </Link>
        )}
        <Link href={`/predict/${courseId}`} className={styles.taskLink} aria-label={`Build a drill deck for ${task.name}`}>
          Drill
        </Link>
      </div>
    </li>
  );
}

function DayCard({
  day,
  isToday,
  courseId,
  latestQuizId,
}: {
  day: PlanDay;
  isToday: boolean;
  courseId: string;
  latestQuizId: string | null;
}) {
  const conceptTasks = day.tasks.filter((t) => t.kind === "concept");
  const otherTasks = day.tasks.filter((t) => t.kind !== "concept");
  const ordered = [...conceptTasks, ...otherTasks];
  return (
    <section className={styles.day} data-today={isToday} aria-label={isToday ? "Today" : formatDay(day.date, { weekday: "long", day: "numeric", month: "long" })}>
      <header className={styles.dayHead}>
        <h3 className={styles.dayTitle}>
          {isToday ? "Today" : formatDay(day.date, { weekday: "short", day: "numeric", month: "short" })}
        </h3>
        <span className={styles.dayMeta}>
          {day.daysUntilExam === 0
            ? "Exam"
            : `${day.daysUntilExam} day${day.daysUntilExam === 1 ? "" : "s"} to exam`}
        </span>
      </header>
      {ordered.length === 0 ? (
        <p className={styles.restDay}>Nothing scheduled. Catch up on anything you skipped.</p>
      ) : (
        <ul className={styles.tasks}>
          {ordered.map((task, i) => (
            <TaskItem key={i} task={task} courseId={courseId} latestQuizId={latestQuizId} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function ExamPlanView({
  courseId,
  courseName,
  examDate,
  canEditDate,
  migrationMissing,
  concepts,
  rankingSource,
  examPaperCount,
  decks,
  cardDueDates,
  latestQuizId,
}: {
  courseId: string;
  courseName: string;
  examDate: string | null;
  canEditDate: boolean;
  migrationMissing: boolean;
  concepts: PlanConcept[];
  rankingSource: "predictor" | "mastery";
  examPaperCount: number;
  decks: PlanDeck[];
  cardDueDates: Array<{ deckId: string; dueAt: string }>;
  latestQuizId: string | null;
}) {
  const ids = useId();
  const today = useLocalToday();
  const [showAll, setShowAll] = useState(false);
  const [state, formAction, saving] = useActionState<ExamDateState, FormData>(setExamDate, {
    error: null,
    saved: false,
  });

  const plan = useMemo(() => {
    if (!today || !examDate) return null;
    const deckTitle = new Map(decks.map((d) => [d.id, d.title]));
    return buildExamPlan({
      today,
      examDate,
      concepts,
      dueCards: cardDueDates.map((c) => ({
        deckId: c.deckId,
        deckTitle: deckTitle.get(c.deckId) ?? "Flashcards",
        dueDate: localISODate(new Date(c.dueAt)),
      })),
    });
  }, [today, examDate, concepts, decks, cardDueDates]);

  const conceptName = useMemo(() => new Map(concepts.map((c) => [c.conceptId, c.name])), [concepts]);

  const daysLeft = plan?.status === "ok" ? plan.days.length - 1 : null;
  const upcoming = plan?.status === "ok" ? plan.days.slice(1) : [];
  const visibleUpcoming = showAll ? upcoming : upcoming.slice(0, UPCOMING_PREVIEW_DAYS);

  return (
    <div className={styles.wrap}>
      <div className={styles.inner}>
        <Link href={`/chat/${courseId}`} className={styles.backLink}>
          ← Back to {courseName}
        </Link>

        <header className={styles.header}>
          <p className={styles.eyebrow}>Exam-week mode</p>
          <h1 className={styles.title}>
            {daysLeft == null
              ? `Plan your run-up to the ${courseName} exam`
              : daysLeft === 0
                ? "Exam day"
                : `${daysLeft} day${daysLeft === 1 ? "" : "s"} to the ${courseName} exam`}
          </h1>
          <p className={styles.sub}>
            {rankingSource === "predictor"
              ? `Topics are ranked by how often they appear in your ${examPaperCount} past paper${examPaperCount === 1 ? "" : "s"}, weighted toward the ones you know least. Each gets spaced reviews that tighten as the exam gets closer, alongside the flashcards SM-2 says are due.`
              : "No past papers yet, so topics are ranked by weakest mastery. Upload past papers (marked as exam papers) to rank by what actually gets asked."}
          </p>
        </header>

        <form action={formAction} className={styles.dateForm}>
          <input type="hidden" name="courseId" value={courseId} />
          <div className={styles.dateField}>
            <label htmlFor={`${ids}-date`} className={styles.label}>
              <CalendarDays size={14} aria-hidden="true" />
              Exam date
            </label>
            <input
              id={`${ids}-date`}
              name="examDate"
              type="date"
              className={styles.dateInput}
              defaultValue={examDate ?? ""}
              min={today ?? undefined}
              disabled={!canEditDate || saving}
              aria-describedby={`${ids}-date-status`}
            />
          </div>
          {canEditDate && (
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : examDate ? "Update date" : "Set date"}
            </Button>
          )}
          <p id={`${ids}-date-status`} className={styles.dateStatus} aria-live="polite">
            {migrationMissing
              ? "Exam dates need migration 0022 applied to the database."
              : state.error
                ? <span className={styles.error}>{state.error}</span>
                : !canEditDate
                  ? "Only the course owner can change the exam date."
                  : state.saved
                    ? "Saved."
                    : null}
          </p>
        </form>

        {!examDate ? (
          <div className={styles.empty}>Set your exam date to get a day-by-day plan.</div>
        ) : !today || !plan ? (
          <div className={styles.loading} aria-busy="true">
            <span className="sr-only">Building your plan…</span>
            <Skeleton style={{ height: "10rem", borderRadius: "var(--radius-2xl)" }} />
            <Skeleton style={{ height: "5rem", borderRadius: "var(--radius-xl)" }} />
          </div>
        ) : plan.status === "past" ? (
          <div className={styles.empty}>
            That exam date has passed. Set the next one to start a new plan.
          </div>
        ) : (
          <>
            {concepts.length === 0 && (
              <p className={styles.note}>
                No topics extracted for this course yet, so the plan only has flashcards. Topics
                appear once your documents finish processing.
              </p>
            )}

            <DayCard day={plan.days[0]} isToday courseId={courseId} latestQuizId={latestQuizId} />

            {upcoming.length > 0 && (
              <section className={styles.upcoming} aria-labelledby={`${ids}-upcoming`}>
                <h2 id={`${ids}-upcoming`} className={styles.sectionTitle}>
                  Coming up
                </h2>
                <div className={styles.dayList}>
                  {visibleUpcoming.map((day) => (
                    <DayCard key={day.date} day={day} isToday={false} courseId={courseId} latestQuizId={latestQuizId} />
                  ))}
                </div>
                {upcoming.length > UPCOMING_PREVIEW_DAYS && (
                  <Button type="button" variant="outline" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
                    {showAll ? "Show fewer days" : `Show all ${upcoming.length} days`}
                  </Button>
                )}
              </section>
            )}

            {plan.droppedConceptIds.length > 0 && (
              <p className={styles.note}>
                Left out to keep the plan focused, {plan.droppedConceptIds.length} lower-priority
                topic{plan.droppedConceptIds.length === 1 ? "" : "s"}:{" "}
                {plan.droppedConceptIds
                  .map((id) => conceptName.get(id))
                  .filter(Boolean)
                  .slice(0, 8)
                  .join(", ")}
                {plan.droppedConceptIds.length > 8 ? "…" : ""}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
