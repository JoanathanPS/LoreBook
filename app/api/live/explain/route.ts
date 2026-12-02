import { NextResponse } from "next/server";
import { groq } from "@ai-sdk/groq";
import { generateText } from "ai";
import { createClient } from "@/lib/supabase/server";
import { enforceQuota } from "@/lib/quota";
import { withRetry } from "@/lib/ai/retry";

export const maxDuration = 30;

/**
 * Host asks "Explain with AI" on a reveal: a short teaching explanation of
 * the right answer and why the popular wrong ones are wrong. Saved on the
 * question, so asking again (or a replay of the game) costs nothing, and
 * players see it on their reveal screen too.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { gameId?: string; idx?: number } | null;
  if (!body?.gameId || typeof body.idx !== "number") {
    return NextResponse.json({ error: "gameId and idx are required" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  // RLS: only the host can read live_questions.
  const { data: q } = await supabase
    .from("live_questions")
    .select("prompt, choices, correct, explanation, ai_explanation")
    .eq("game_id", body.gameId)
    .eq("idx", body.idx)
    .maybeSingle();
  if (!q) return NextResponse.json({ error: "Question not found." }, { status: 404 });
  if (q.ai_explanation) return NextResponse.json({ text: q.ai_explanation });

  const limited = await enforceQuota(supabase, "chat");
  if (limited) return limited;

  // Which wrong answers the class picked, so the explanation tackles them.
  const { data: answers } = await supabase
    .from("live_answers")
    .select("choice")
    .eq("game_id", body.gameId)
    .eq("idx", body.idx);
  const choices = q.choices as string[];
  const counts = choices.map((_, k) => (answers ?? []).filter((a) => a.choice === k).length);
  const lines = choices.map((c, k) => `${String.fromCharCode(65 + k)}. ${c}${k === q.correct ? " (correct)" : ""} [picked by ${counts[k]}]`);

  try {
    const { text } = await withRetry(
      () =>
        generateText({
          model: groq("openai/gpt-oss-20b"),
          system:
            "You are a teacher explaining a quiz answer to the class on a projector right after they answered. In 3 or 4 short sentences, plain words, no headings or lists: say why the correct answer is right, then why the most-picked wrong answer is tempting but wrong. Use \\( ... \\) for maths. Write in the question's language.",
          prompt: `Question: ${q.prompt}\n${lines.join("\n")}\nShort explanation already given: ${q.explanation || "none"}`,
        }),
      { label: "Groq (live explain)" },
    );
    const clean = text.trim().slice(0, 1200);
    await supabase.from("live_questions").update({ ai_explanation: clean }).eq("game_id", body.gameId).eq("idx", body.idx);
    return NextResponse.json({ text: clean });
  } catch (err) {
    console.error("[live] explain failed", err);
    return NextResponse.json({ error: "Couldn't explain that one. Try again." }, { status: 500 });
  }
}
