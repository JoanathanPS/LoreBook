import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { enforceQuota } from "@/lib/quota";
import {
  generateFromTopic,
  generateLiveQuestions,
  parseImportedQuestions,
  type Difficulty,
  type DraftOptions,
} from "@/lib/live/generate";
import { DEFAULT_TIME_LIMIT, TIME_LIMITS, type LiveQuestionDraft } from "@/lib/live/types";
import type { QuizQuestion } from "@/lib/ai/generate";
import { draftLimit } from "@/lib/live/plans";

export const maxDuration = 120;

/** Imported text beyond this is cut (5 model calls of ~12k characters). */
const MAX_IMPORT_CHARS = 60000;

interface Body {
  source?: "course" | "topic" | "import" | "quiz";
  courseId?: string;
  quizId?: string;
  topics?: unknown;
  topic?: string;
  text?: string;
  count?: unknown;
  timeLimit?: unknown;
  difficulty?: unknown;
  language?: unknown;
  level?: unknown;
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/**
 * Creates a draft live game and fills it with questions, from one of:
 * - course: AI drafts cited questions from the course sources
 * - topic: AI drafts questions on a typed topic, no sources needed
 * - import: AI reads pasted text or a file (CSV, worksheet...) into questions
 * - quiz: copies an existing LoreBook quiz, no AI
 * The three AI sources count against the generation quota.
 */
export async function POST(request: Request) {
  const body = ((await request.json().catch(() => null)) ?? {}) as Body;
  const source = body.source ?? (body.quizId ? "quiz" : "course");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (user.is_anonymous) return NextResponse.json({ error: "Sign up to host a game." }, { status: 403 });

  const asked = typeof body.count === "number" ? Math.round(body.count) : 10;
  const tl = typeof body.timeLimit === "number" ? body.timeLimit : DEFAULT_TIME_LIMIT;
  const difficulty = (["easy", "medium", "hard", "mixed"] as const).includes(body.difficulty as Difficulty)
    ? (body.difficulty as Difficulty)
    : "mixed";
  const options: DraftOptions = {
    count: Math.min(draftLimit(), Math.max(1, asked)),
    timeLimit: TIME_LIMITS.includes(tl) ? tl : DEFAULT_TIME_LIMIT,
    difficulty,
    language: str(body.language, 40) || "English",
    level: str(body.level, 80) || undefined,
  };

  let courseId: string | null = null;
  let title = "Live quiz";
  let questions: LiveQuestionDraft[];

  try {
    if (source === "quiz") {
      const { data: quiz } = await supabase
        .from("study_artifacts")
        .select("id, title, course_id, content, status")
        .eq("id", body.quizId ?? "")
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
    } else if (source === "topic") {
      const topic = str(body.topic, 1500);
      if (topic.length < 3) return NextResponse.json({ error: "Say what the quiz is about." }, { status: 400 });
      const limited = await enforceQuota(supabase, "generation");
      if (limited) return limited;
      title = topic.split("\n")[0].slice(0, 80);
      questions = await generateFromTopic(
        `Topic: ${topic}`,
        options,
      );
    } else if (source === "import") {
      const text = typeof body.text === "string" ? body.text.slice(0, MAX_IMPORT_CHARS) : "";
      if (text.trim().length < 10) return NextResponse.json({ error: "Paste or upload some questions first." }, { status: 400 });
      const limited = await enforceQuota(supabase, "generation");
      if (limited) return limited;
      title = str(body.topic, 80) || "Imported quiz";
      questions = await parseImportedQuestions(text, options.timeLimit);
    } else {
      courseId = body.courseId ?? null;
      if (!courseId) return NextResponse.json({ error: "Pick a course." }, { status: 400 });
      const { data: course } = await supabase.from("courses").select("id, name").eq("id", courseId).maybeSingle();
      if (!course) return NextResponse.json({ error: "Course not found." }, { status: 404 });
      const limited = await enforceQuota(supabase, "generation");
      if (limited) return limited;
      const topics = Array.isArray(body.topics)
        ? (body.topics as unknown[]).filter((t): t is string => typeof t === "string" && t.trim() !== "").slice(0, 6)
        : [];
      title = topics.length ? `${course.name}: ${topics.slice(0, 2).join(" & ")}` : (course.name as string);
      questions = await generateLiveQuestions(supabase, courseId, topics, options);
    }
  } catch (err) {
    console.error("[live] question drafting failed", err);
    const message = err instanceof Error ? err.message : "Couldn't draft questions.";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  if (questions.length === 0) {
    return NextResponse.json({ error: "No questions found in that. Try pasting just the questions." }, { status: 422 });
  }

  const { data: game, error } = await supabase
    .from("live_games")
    .insert({ host_id: user.id, course_id: courseId, title: title.slice(0, 120) || "Live quiz" })
    .select("id")
    .single();
  if (error || !game) {
    console.error("[live] game insert failed", error);
    return NextResponse.json({ error: "Couldn't create the game. Try again." }, { status: 500 });
  }

  const { error: saveError } = await supabase.rpc("save_live_questions", {
    p_game_id: game.id,
    p_title: null,
    p_questions: questions.slice(0, 50),
  });
  if (saveError) {
    console.error("[live] save questions failed", saveError);
    await supabase.from("live_games").delete().eq("id", game.id);
    return NextResponse.json({ error: `Couldn't save the questions: ${saveError.message}` }, { status: 500 });
  }

  return NextResponse.json({ id: game.id, count: questions.length });
}
