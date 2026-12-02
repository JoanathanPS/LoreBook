import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { enforceQuota } from "@/lib/quota";
import { generateLiveQuestions } from "@/lib/live/generate";
import { DEFAULT_TIME_LIMIT, type LiveQuestionDraft } from "@/lib/live/types";
import type { QuizQuestion } from "@/lib/ai/generate";
import { draftLimit } from "@/lib/live/plans";

export const maxDuration = 120;

/**
 * Creates a draft live game and fills it with questions.
 * { courseId, topics?, count? } drafts `count` (default 10) cited questions with AI (counts against
 * the generation quota); { quizId } copies an existing quiz, no AI.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { courseId?: string; topics?: unknown; quizId?: string; count?: unknown }
    | null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (user.is_anonymous) return NextResponse.json({ error: "Sign up to host a game." }, { status: 403 });

  let courseId = body?.courseId ?? null;
  let title = "Live quiz";
  let questions: LiveQuestionDraft[];

  try {
    if (body?.quizId) {
      const { data: quiz } = await supabase
        .from("study_artifacts")
        .select("id, title, course_id, content, status")
        .eq("id", body.quizId)
        .eq("kind", "quiz")
        .maybeSingle();
      const qs = (quiz?.content as { questions?: QuizQuestion[] } | null)?.questions ?? [];
      if (!quiz || quiz.status !== "ready" || qs.length === 0) {
        return NextResponse.json({ error: "That quiz isn't ready to play." }, { status: 404 });
      }
      courseId = quiz.course_id as string;
      title = (quiz.title as string).replace(/^Quiz[:\s—-]*/i, "").trim() || "Live quiz";
      questions = qs.map((q) => ({
        prompt: q.prompt,
        choices: q.choices,
        correct: q.correctIndex,
        explanation: q.explanation ?? "",
        citation: null,
        time_limit: DEFAULT_TIME_LIMIT,
      }));
    } else {
      if (!courseId) return NextResponse.json({ error: "Pick a course." }, { status: 400 });
      const { data: course } = await supabase.from("courses").select("id, name").eq("id", courseId).maybeSingle();
      if (!course) return NextResponse.json({ error: "Course not found." }, { status: 404 });

      const limited = await enforceQuota(supabase, "generation");
      if (limited) return limited;

      const topics = Array.isArray(body?.topics)
        ? (body.topics as unknown[]).filter((t): t is string => typeof t === "string" && t.trim() !== "").slice(0, 6)
        : [];
      title = topics.length ? `${course.name}: ${topics.slice(0, 2).join(" & ")}` : (course.name as string);
      const asked = typeof body?.count === "number" ? Math.round(body.count) : 10;
      const count = Math.min(draftLimit(), Math.max(1, asked));
      questions = await generateLiveQuestions(supabase, courseId, topics, count);
    }
  } catch (err) {
    console.error("[live] question drafting failed", err);
    const message = err instanceof Error ? err.message : "Couldn't draft questions.";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  const { data: game, error } = await supabase
    .from("live_games")
    .insert({ host_id: user.id, course_id: courseId, title: title.slice(0, 120) })
    .select("id")
    .single();
  if (error || !game) {
    console.error("[live] game insert failed", error);
    return NextResponse.json({ error: "Couldn't create the game. Try again." }, { status: 500 });
  }

  const { error: saveError } = await supabase.rpc("save_live_questions", {
    p_game_id: game.id,
    p_title: null,
    p_questions: questions,
  });
  if (saveError) {
    console.error("[live] save questions failed", saveError);
    await supabase.from("live_games").delete().eq("id", game.id);
    return NextResponse.json({ error: `Couldn't save the questions: ${saveError.message}` }, { status: 500 });
  }

  return NextResponse.json({ id: game.id });
}
