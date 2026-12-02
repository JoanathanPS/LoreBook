import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withRetry } from "@/lib/ai/retry";
import { embedQuery } from "@/lib/ai/embeddings";
import { DEFAULT_TIME_LIMIT, type LiveQuestionDraft } from "./types";
import { DRAFT_BATCH } from "./plans";

const MODEL = groq("openai/gpt-oss-120b");
const MAX_CONTEXT_CHARS = 16000;
/** Parallel model calls; more trips Groq's per-minute token limit. */
const MAX_PARALLEL = 3;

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
 * Bigger drafts fetch more passages so batches don't repeat each other.
 */
async function livePassages(
  supabase: SupabaseClient,
  courseId: string,
  topics: string[],
  count: number,
): Promise<Passage[]> {
  const want = Math.min(60, Math.max(12, count + 4));
  const passages: Passage[] = [];

  if (topics.length > 0) {
    const perTopic = Math.max(3, Math.ceil(want / topics.length));
    await Promise.all(
      topics.slice(0, 6).map(async (topic) => {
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
      }),
    );
  }

  if (passages.length === 0) {
    const { data: docs } = await supabase
      .from("documents")
      .select("id, title, content_sha256")
      .eq("course_id", courseId)
      .order("created_at", { ascending: false })
      .limit(24);
    const seen = new Set<string>();
    const unique = (docs ?? [])
      .filter((d) => {
        const key = (d.content_sha256 as string | null) ?? (d.id as string);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 12);
    const perDoc = Math.max(2, Math.ceil(want / Math.max(1, unique.length)));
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
    // Interleave documents so every batch sees several sources.
    const longest = Math.max(0, ...chunks.map((c) => c.length));
    for (let i = 0; i < longest; i++) for (const list of chunks) if (list[i]) passages.push(list[i]);
  }

  const seenText = new Set<string>();
  return passages.filter((p) => {
    const key = p.content.slice(0, 120);
    if (seenText.has(key)) return false;
    seenText.add(key);
    return true;
  });
}

function contextText(passages: Passage[]): string {
  let out = "";
  for (const p of passages) {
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

async function draftBatch(context: string, count: number, focus: string): Promise<LiveQuestionDraft[]> {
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

/**
 * Drafts `count` questions. Up to DRAFT_BATCH per model call; bigger drafts
 * split the passages between calls (so they ask about different material)
 * and run up to MAX_PARALLEL calls at once.
 */
export async function generateLiveQuestions(
  supabase: SupabaseClient,
  courseId: string,
  topics: string[],
  count = 10,
): Promise<LiveQuestionDraft[]> {
  const passages = await livePassages(supabase, courseId, topics, count);
  if (passages.length === 0) throw new Error("This course has no processed material yet. Wait for uploads to finish.");

  const batches = Math.ceil(count / DRAFT_BATCH);
  const topicLine = topics.length ? `Focus on these topics: ${topics.join(", ")}.` : "Cover a spread of topics.";
  // Enough passages: each batch gets its own share. Too few: all batches
  // share them and are told which part to lean on.
  const split = passages.length >= batches * 3;

  const jobs = Array.from({ length: batches }, (_, b) => {
    const n = Math.min(DRAFT_BATCH, count - b * DRAFT_BATCH);
    const mine = split ? passages.filter((_, i) => i % batches === b) : passages;
    const focus =
      batches > 1 && !split ? `${topicLine} This is part ${b + 1} of ${batches}: ask about different details than other parts would.` : topicLine;
    return () => draftBatch(contextText(mine), n, focus);
  });

  const results: LiveQuestionDraft[][] = [];
  for (let i = 0; i < jobs.length; i += MAX_PARALLEL) {
    const settled = await Promise.allSettled(jobs.slice(i, i + MAX_PARALLEL).map((j) => j()));
    for (const s of settled) {
      if (s.status === "fulfilled") results.push(s.value);
      else console.error("[live] a draft batch failed:", s.reason);
    }
  }

  const seen = new Set<string>();
  const out = results.flat().filter((q) => {
    const key = q.prompt.toLowerCase().replace(/\W+/g, " ").trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (out.length === 0) throw new Error("Couldn't draft questions. Try again in a minute.");
  return out.slice(0, count);
}
