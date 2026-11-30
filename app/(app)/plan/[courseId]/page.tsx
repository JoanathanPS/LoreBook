import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { GradientMesh } from "@/components/marketing/GradientMesh";
import { ExamPlanView, type PlanDeck } from "@/components/plan/ExamPlanView";
import { loadCoursePriorities } from "@/lib/study/priorities";
import type { PlanConcept } from "@/lib/study/exam-plan";

const MAX_CARDS = 3000;

export default async function PlanPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [courseResult, coursePriorities, { data: decks }, { data: latestQuiz }] = await Promise.all([
    supabase.from("courses").select("id, name, user_id, exam_date").eq("id", courseId).maybeSingle(),
    loadCoursePriorities(supabase, courseId),
    supabase
      .from("study_artifacts")
      .select("id, title")
      .eq("course_id", courseId)
      .eq("kind", "flashcard_deck")
      .eq("status", "ready"),
    supabase
      .from("study_artifacts")
      .select("id")
      .eq("course_id", courseId)
      .eq("kind", "quiz")
      .eq("status", "ready")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  // Before migration 0022 the exam_date column doesn't exist; still render.
  let course: { id: string; name: string; user_id: string; exam_date: string | null } | null =
    courseResult.data;
  const migrationMissing = !!courseResult.error && /exam_date/.test(courseResult.error.message);
  if (migrationMissing) {
    const { data } = await supabase
      .from("courses")
      .select("id, name, user_id")
      .eq("id", courseId)
      .maybeSingle();
    course = data ? { ...data, exam_date: null } : null;
  }
  if (!course) notFound();

  const deckIds = (decks ?? []).map((d) => d.id);
  // Cards due on or before the exam (or due now, when no date is set yet).
  // The cutoff is a day past the exam so local-time-zone days aren't clipped.
  const cutoff = course.exam_date
    ? new Date(Date.parse(`${course.exam_date}T00:00:00Z`) + 2 * 24 * 60 * 60 * 1000).toISOString()
    : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { data: cards } = deckIds.length
    ? await supabase
        .from("flashcards")
        .select("deck_id, due_at")
        .in("deck_id", deckIds)
        .lte("due_at", cutoff)
        .order("due_at", { ascending: true })
        .limit(MAX_CARDS)
    : { data: [] as Array<{ deck_id: string; due_at: string }> };

  const { priorities, allConcepts, examPaperCount } = coursePriorities;
  const rankingSource = priorities.length > 0 ? "predictor" : "mastery";
  const concepts: PlanConcept[] =
    priorities.length > 0
      ? priorities.map((p) => ({
          conceptId: p.conceptId,
          name: p.name,
          priority: p.priority,
          mastery: p.mastery,
        }))
      : // No past papers yet: fall back to weakest-first.
        allConcepts.map((c) => ({ ...c, priority: 1 - c.mastery }));

  const decksOut: PlanDeck[] = (decks ?? []).map((d) => ({ id: d.id, title: d.title }));

  return (
    <>
      <GradientMesh />
      <ExamPlanView
        courseId={course.id}
        courseName={course.name}
        examDate={course.exam_date}
        canEditDate={course.user_id === user.id && !migrationMissing}
        migrationMissing={migrationMissing}
        concepts={concepts}
        rankingSource={rankingSource}
        examPaperCount={examPaperCount}
        decks={decksOut}
        cardDueDates={(cards ?? []).map((c) => ({ deckId: c.deck_id, dueAt: c.due_at }))}
        latestQuizId={latestQuiz?.id ?? null}
      />
    </>
  );
}
