import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { GradientMesh } from "@/components/marketing/GradientMesh";
import { GradeAnswerView, type PastPaper } from "@/components/grade/GradeAnswerView";
import {
  attemptFromRow,
  extractQuestionCandidates,
  GRADING_ATTEMPT_COLUMNS,
  type GradingAttemptRow,
} from "@/lib/grade/types";

const MAX_PAPERS = 6;
const MAX_CHUNKS = 240;
const MAX_QUESTIONS_PER_PAPER = 40;

export default async function GradePage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: course }, { data: papers }, { data: attempts, error: attemptsError }] =
    await Promise.all([
      supabase.from("courses").select("id, name").eq("id", courseId).single(),
      supabase
        .from("documents")
        .select("id, title")
        .eq("course_id", courseId)
        .eq("is_exam_paper", true)
        .eq("status", "ready")
        .order("created_at", { ascending: false })
        .limit(MAX_PAPERS),
      supabase
        .from("grading_attempts")
        .select(GRADING_ATTEMPT_COLUMNS)
        .eq("course_id", courseId)
        .order("created_at", { ascending: false })
        .limit(20)
        .returns<GradingAttemptRow[]>(),
    ]);
  if (!course) notFound();

  const paperIds = (papers ?? []).map((p) => p.id);
  const { data: chunks } = paperIds.length
    ? await supabase
        .from("document_chunks")
        .select("document_id, chunk_index, content")
        .in("document_id", paperIds)
        .order("chunk_index", { ascending: true })
        .limit(MAX_CHUNKS)
    : { data: [] as Array<{ document_id: string; chunk_index: number; content: string }> };

  const pastPapers: PastPaper[] = (papers ?? []).map((p) => {
    const seen = new Set<string>();
    const questions: string[] = [];
    for (const c of chunks ?? []) {
      if (c.document_id !== p.id) continue;
      for (const q of extractQuestionCandidates(c.content)) {
        const trimmed = q.length > 1200 ? `${q.slice(0, 1200)}…` : q;
        if (seen.has(trimmed)) continue;
        seen.add(trimmed);
        questions.push(trimmed);
      }
    }
    return { id: p.id, title: p.title, questions: questions.slice(0, MAX_QUESTIONS_PER_PAPER) };
  });

  return (
    <>
      <GradientMesh />
      <GradeAnswerView
        courseId={course.id}
        courseName={course.name}
        pastPapers={pastPapers}
        initialAttempts={(attempts ?? []).map(attemptFromRow)}
        historyUnavailable={!!attemptsError}
      />
    </>
  );
}
