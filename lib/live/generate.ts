import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withRetry } from "@/lib/ai/retry";
import { embedQuery } from "@/lib/ai/embeddings";
import { DEFAULT_TIME_LIMIT, type LiveQuestionDraft } from "./types";

const MODEL = groq("openai/gpt-oss-120b");
const MAX_CONTEXT_CHARS = 16000;

const MATH_RULE =
  "For maths, wrap inline symbols in \\( ... \\) and standalone equations in \\[ ... \\]. Keep choices short; use inline maths only inside choices.";

interface Passage {
  title: string;
  page: number | null;
  content: string;
}

function label(p: Passage) {
  return `[${p.title}${p.page ? `, p. ${p.page}` : ""}]`;
}

/**
 * Passages labelled with document and page, so each question can cite
 * where its answer comes from. With topics: the closest chunks to each
 * topic. Without: the first chunks of each document in the course.
 */
async function liveContext(supabase: SupabaseClient, courseId: string, topics: string[]): Promise<string> {
  const passages: Passage[] = [];

  if (topics.length > 0) {
    const perTopic = Math.max(3, Math.ceil(12 / topics.length));
    for (const topic of topics.slice(0, 6)) {
      try {
        const embedding = await embedQuery(topic);
        const { data } = await supabase.rpc("match_document_chunks", {
          query_embedding: embedding,
          match_course_id: courseId,
          match_count: perTopic,
        });
        for (const c of (data ?? []) as Array<{ content: string; document_title: string; page_ref: number | null }>) {
          passages.push({ title: c.document_title, page: c.page_ref, content: c.content });
        }
      } catch (err) {
        console.error("[live] topic retrieval failed:", err);
      }
    }
  }

  if (passages.length === 0) {
    const { data: docs } = await supabase
      .from("documents")
      .select("id, title, content_sha256")
      .eq("course_id", courseId)
      .order("created_at", { ascending: false })
      .limit(20);
    const seen = new Set<string>();
    const unique = (docs ?? [])
      .filter((d) => {
        const key = (d.content_sha256 as string | null) ?? (d.id as string);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 8);
    const perDoc = Math.max(2, Math.ceil(10 / Math.max(1, unique.length)));
    const chunks = await Promise.all(
      unique.map(async (d) => {
        const { data } = await supabase
          .from("document_chunks")
          .select("content, page_ref")
          .eq("document_id", d.id)
          .order("chunk_index", { ascending: true })
          .limit(perDoc);
        return (data ?? []).map((c) => ({
          title: (d.title as string) ?? "Untitled",
          page: (c.page_ref as number | null) ?? null,
          content: c.content as string,
        }));
      }),
    );
    passages.push(...chunks.flat());
  }

  const seenText = new Set<string>();
  let out = "";
  for (const p of passages) {
    const key = p.content.slice(0, 120);
    if (seenText.has(key)) continue;
    seenText.add(key);
    const block = `${label(p)}\n${p.content}\n\n`;
    if (out.length + block.length > MAX_CONTEXT_CHARS) break;
    out += block;
  }
  return out.trim();
}

const schema = z.object({
  questions: z
    .array(
      z.object({
        prompt: z.string().describe("The question, one or two sentences"),
        choices: z.array(z.string()).length(4).describe("Four short answer choices"),
        correctIndex: z.number().int().min(0).max(3),
        explanation: z.string().describe("One sentence on why the answer is right"),
        document: z.string().describe("Title of the passage the answer comes from, exactly as in its [label]"),
        page: z.number().int().nullable().describe("Page number from the passage label, or null if it has none"),
      }),
    )
    .min(1),
});

export async function generateLiveQuestions(
  supabase: SupabaseClient,
  courseId: string,
  topics: string[],
  count = 10,
): Promise<LiveQuestionDraft[]> {
  const context = await liveContext(supabase, courseId, topics);
  if (!context) throw new Error("This course has no processed material yet. Wait for uploads to finish.");

  const focus = topics.length ? `Focus on these topics: ${topics.join(", ")}.` : "Cover a spread of topics.";
  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema,
        system: `Write ${count} multiple-choice questions for a fast classroom quiz game, from the passages below. ${focus}

- Each question has exactly 4 choices and one correct answer. Distractors are plausible, not silly.
- Players have about 20 seconds: the prompt is short (under 160 characters) and each choice is under 70 characters.
- Test understanding, not trivia about the document itself.
- Vary which position holds the correct answer.
- explanation: one sentence, under 200 characters, saying why the answer is right.
- document and page: copy them from the [label] of the passage the answer comes from.
- ${MATH_RULE}`,
        prompt: context,
      }),
    { label: "Groq (live quiz)" },
  );

  return object.questions.slice(0, count).map((q) => ({
    prompt: q.prompt.trim(),
    choices: q.choices.map((c) => c.trim()),
    correct: q.correctIndex,
    explanation: q.explanation.trim(),
    citation: q.document ? { document: q.document.trim(), page: q.page ?? null } : null,
    time_limit: DEFAULT_TIME_LIMIT,
  }));
}
