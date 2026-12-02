import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { enforceQuota } from "@/lib/quota";
import { loadExaminer } from "@/lib/study/examiner";
import { writeModelAnswer } from "@/lib/grade/model-answer";

export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A cited full-marks answer to a question, in the shape its marks need. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { courseId?: string; question?: string; marks?: number } | null;
  const courseId = String(body?.courseId ?? "");
  const question = String(body?.question ?? "").trim();
  if (!UUID_RE.test(courseId)) return NextResponse.json({ error: "Missing course." }, { status: 400 });
  if (question.length < 5 || question.length > 4000) return NextResponse.json({ error: "Give the question first." }, { status: 400 });
  const marks = Number.isFinite(body?.marks) ? Math.max(1, Math.min(100, Math.round(Number(body!.marks)))) : null;

  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const { data: course } = await supabase.from("courses").select("id").eq("id", courseId).maybeSingle();
  if (!course) return NextResponse.json({ error: "Course not found." }, { status: 404 });

  const limited = await enforceQuota(supabase, "generation");
  if (limited) return limited;

  try {
    const examiner = await loadExaminer(supabase, courseId).catch(() => null);
    const result = await writeModelAnswer(supabase, courseId, question, marks, examiner?.profile);
    return NextResponse.json(result);
  } catch (err) {
    console.error("[model-answer] failed:", err);
    const message = err instanceof Error && err.message.startsWith("Your course") ? err.message : "Couldn't write the model answer. Try again.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
