import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { enforceQuota } from "@/lib/quota";
import { markAnswer } from "@/lib/study/mock-paper";
import { nudgeMastery } from "@/lib/study/mastery";
import { loadExaminer } from "@/lib/study/examiner";

export const maxDuration = 60;

interface Body {
  stationId: string;
  question: string;
  marks: number;
  markScheme: string[];
  answer: string;
}

/** Marks one mock-paper answer and moves the topic's mastery with the result. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: courseId } = await params;
  const body = (await request.json().catch(() => null)) as Body | null;
  if (!body?.answer?.trim() || !body.question || !Array.isArray(body.markScheme)) {
    return NextResponse.json({ error: "Write an answer first." }, { status: 400 });
  }
  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const limited = await enforceQuota(supabase, "grade");
  if (limited) return limited;

  try {
    const marks = Math.max(1, Math.min(20, Math.round(body.marks)));
    const examiner = await loadExaminer(supabase, courseId).catch(() => null);
    const result = await markAnswer(
      { question: body.question.slice(0, 800), marks, markScheme: body.markScheme.slice(0, 10) },
      body.answer,
      examiner?.profile,
    );
    // Kept like a photo-graded answer so a class teacher can see and re-mark it.
    const { error: saveError } = await supabase.from("grading_attempts").insert({
      user_id: userId,
      course_id: courseId,
      source: "mock",
      question: body.question.slice(0, 800),
      answer_transcript: body.answer.slice(0, 4000),
      awarded_marks: result.awarded,
      max_marks: marks,
      summary: result.feedback,
    });
    if (saveError) console.warn("[mock-paper] couldn't save the marked answer:", saveError.message);
    if (body.stationId) await nudgeMastery(supabase, userId, [body.stationId], result.awarded / marks);
    return NextResponse.json(result);
  } catch (err) {
    console.error("[mock-paper] marking failed:", err);
    return NextResponse.json({ error: "Couldn't mark that answer. Try again." }, { status: 500 });
  }
}
