import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withRetry } from "@/lib/ai/retry";
import { embedQuery } from "@/lib/ai/embeddings";
import type { LiveQuestionDraft } from "./types";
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

export type Difficulty = "easy" | "medium" | "hard" | "mixed";

export interface DraftOptions {
  count: number;
  /** Seconds per question. */
  timeLimit: number;
  difficulty: Difficulty;
  /** Answer language, e.g. "English", "Tamil". */
  language: string;
  /** Who it's for, e.g. "Class 8", "first-year engineering". */
  level?: string;
}

const DIFFICULTY_LINE: Record<Difficulty, string> = {
  easy: "Make them easy: core facts and definitions most of the class should get.",
  medium: "Medium difficulty: applying ideas, not just recall.",
  hard: "Make them hard: multi-step reasoning, subtle distinctions, close distractors.",
  mixed: "Mix difficulty: about a third easy, a third medium, a third hard.",
};

function styleRules(o: DraftOptions): string {
  const chars = o.timeLimit <= 10 ? 90 : o.timeLimit <= 20 ? 160 : 260;
  return `${DIFFICULTY_LINE[o.difficulty]}${o.level ? ` Pitch them at: ${o.level}.` : ""}
- Write everything in ${o.language || "English"}.
- Players have ${o.timeLimit} seconds: keep the prompt under ${chars} characters and each choice under 70.
- Each question has exactly 4 choices and one correct answer. Distractors are plausible, not silly.
- Vary which position holds the correct answer.
- explanation: one sentence, under 200 characters, saying why the answer is right.
- ${MATH_RULE}`;
}

async function draftBatch(context: string, count: number, focus: string, o: DraftOptions): Promise<LiveQuestionDraft[]> {
  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema,
        system: `Write ${count} multiple-choice questions for a fast classroom quiz game, from the passages below. ${focus}

- Test understanding, not trivia about the document itself.
- document and page: copy them from the [label] of the passage the answer comes from.
${styleRules(o)}`,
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
    time_limit: o.timeLimit,
  }));
}

type TopUp = (missing: number, avoid: string) => Promise<LiveQuestionDraft[]>;

function avoidList(qs: LiveQuestionDraft[]): string {
  return `Do not repeat or rephrase any of these questions:\n${qs.map((q) => `- ${q.prompt}`).join("\n")}`;
}

/**
 * Runs draft jobs MAX_PARALLEL at a time, keeps what succeeds, drops
 * repeats. Models sometimes return fewer questions than asked (or a batch
 * fails); `topUp` then asks for the missing ones, at most twice.
 */
async function runBatches(
  jobs: (() => Promise<LiveQuestionDraft[]>)[],
  count: number,
  topUp?: TopUp,
): Promise<LiveQuestionDraft[]> {
  const results: LiveQuestionDraft[][] = [];
  for (let i = 0; i < jobs.length; i += MAX_PARALLEL) {
    const settled = await Promise.allSettled(jobs.slice(i, i + MAX_PARALLEL).map((j) => j()));
    for (const s of settled) {
      if (s.status === "fulfilled") results.push(s.value);
      else console.error("[live] a draft batch failed:", s.reason);
    }
  }
  const seen = new Set<string>();
  const keep = (q: LiveQuestionDraft) => {
    const key = q.prompt.toLowerCase().replace(/\W+/g, " ").trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const out = results.flat().filter(keep);
  for (let round = 0; topUp && round < 2 && out.length < count; round++) {
    try {
      out.push(...(await topUp(Math.min(DRAFT_BATCH, count - out.length), avoidList(out))).filter(keep));
    } catch (err) {
      console.error("[live] top-up failed:", err);
      break;
    }
  }
  if (out.length === 0) throw new Error("Couldn't find or draft any questions. Try again in a minute.");
  return out.slice(0, count);
}

/**
 * Drafts questions from a course's sources. Up to DRAFT_BATCH per model
 * call; bigger drafts split the passages between calls (so they ask about
 * different material) and run up to MAX_PARALLEL calls at once.
 */
export async function generateLiveQuestions(
  supabase: SupabaseClient,
  courseId: string,
  topics: string[],
  o: DraftOptions,
): Promise<LiveQuestionDraft[]> {
  const passages = await livePassages(supabase, courseId, topics, o.count);
  if (passages.length === 0) throw new Error("This course has no processed material yet. Wait for uploads to finish.");

  const batches = Math.ceil(o.count / DRAFT_BATCH);
  const topicLine = topics.length ? `Focus on these topics: ${topics.join(", ")}.` : "Cover a spread of topics.";
  // Enough passages: each batch gets its own share. Too few: all batches
  // share them and are told which part to lean on.
  const split = passages.length >= batches * 3;

  const jobs = Array.from({ length: batches }, (_, b) => {
    const n = Math.min(DRAFT_BATCH, o.count - b * DRAFT_BATCH);
    const mine = split ? passages.filter((_, i) => i % batches === b) : passages;
    const focus =
      batches > 1 && !split ? `${topicLine} This is part ${b + 1} of ${batches}: ask about different details than other parts would.` : topicLine;
    return () => draftBatch(contextText(mine), n, focus, o);
  });
  return runBatches(jobs, o.count, (missing, avoid) => draftBatch(contextText(passages), missing, `${topicLine}
${avoid}`, o));
}

const topicSchema = z.object({
  questions: z
    .array(
      z.object({
        prompt: z.string(),
        choices: z.array(z.string()).length(4),
        correctIndex: z.number().int().min(0).max(3),
        explanation: z.string(),
      }),
    )
    .min(1),
});

async function topicBatch(topic: string, n: number, extra: string, o: DraftOptions): Promise<LiveQuestionDraft[]> {
  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema: topicSchema,
        system: `You write accurate multiple-choice questions for a fast classroom quiz game. Write exactly ${n} questions on the topic the teacher gives. Only use facts you are sure of.${extra ? `
${extra}` : ""}
${styleRules(o)}`,
        prompt: topic,
      }),
    { label: "Groq (live quiz topic)" },
  );
  return object.questions.slice(0, n).map((q) => ({
    prompt: q.prompt.trim(),
    choices: q.choices.map((c) => c.trim()),
    correct: q.correctIndex,
    explanation: q.explanation.trim(),
    citation: null,
    time_limit: o.timeLimit,
  }));
}

/** Drafts questions on any topic the teacher types, no sources needed. */
export async function generateFromTopic(topic: string, o: DraftOptions): Promise<LiveQuestionDraft[]> {
  const batches = Math.ceil(o.count / DRAFT_BATCH);
  const jobs = Array.from({ length: batches }, (_, b) => () => {
    const n = Math.min(DRAFT_BATCH, o.count - b * DRAFT_BATCH);
    const part = batches > 1 ? `This is part ${b + 1} of ${batches}: cover different sub-topics than other parts would.` : "";
    return topicBatch(topic, n, part, o);
  });
  return runBatches(jobs, o.count, (missing, avoid) => topicBatch(topic, missing, avoid, o));
}

/** Smaller, faster model for reading imported files: it extracts, it doesn't invent. */
const IMPORT_MODEL = groq("openai/gpt-oss-20b");
const IMPORT_CHUNK = 12000;

const importSchema = z.object({
  questions: z.array(
    z.object({
      prompt: z.string(),
      choices: z.array(z.string()).min(2).max(4),
      correctIndex: z.number().int().min(0).max(3),
      answerGiven: z.boolean().describe("true if the file marked the correct answer, false if you worked it out"),
      explanation: z.string(),
    }),
  ),
});

/**
 * Turns whatever the teacher pasted or uploaded (CSV from another quiz
 * app, a worksheet, a list of questions with or without answers) into
 * questions. Long files are read in chunks (5 at most).
 */
export async function parseImportedQuestions(text: string, timeLimit: number): Promise<LiveQuestionDraft[]> {
  const clean = text.replace(/\r/g, "").trim();
  if (!clean) throw new Error("The file is empty.");
  const chunks: string[] = [];
  let rest = clean;
  while (rest.length > 0 && chunks.length < 5) {
    if (rest.length <= IMPORT_CHUNK) {
      chunks.push(rest);
      break;
    }
    const cut = rest.lastIndexOf("\n", IMPORT_CHUNK);
    const at = cut > IMPORT_CHUNK / 2 ? cut : IMPORT_CHUNK;
    chunks.push(rest.slice(0, at));
    rest = rest.slice(at);
  }

  const jobs = chunks.map((chunk) => async () => {
    const { object } = await withRetry(
      () =>
        generateObject({
          model: IMPORT_MODEL,
          schema: importSchema,
          system: `The text below was pasted or uploaded by a teacher. It may be a CSV or spreadsheet export from another quiz app, a worksheet, or a plain list. Find every quiz question in it and return it as multiple choice.

- Keep each question's wording. Ignore headers, instructions, scores and other non-question rows.
- prompt is the question only: no number in front ("4." or "Q4)") and no choices written after it.
- If choices are given, keep them (2 to 4). If there are more than 4, keep the correct one and the 3 best others.
- If no choices are given, write the correct answer plus 3 plausible wrong ones.
- If the correct answer is marked (a column, an asterisk, "Ans:", bold, a letter), use it and set answerGiven true. Otherwise work it out yourself and set answerGiven false.
- explanation: one short sentence on why the answer is right, in the question's language.
- If there are no questions at all, return an empty list.
- ${MATH_RULE}`,
          prompt: chunk,
        }),
      { label: "Groq (live import)" },
    );
    return object.questions
      .filter((q) => q.prompt.trim() && q.choices.length >= 2 && q.correctIndex < q.choices.length)
      .map((q) => ({
        prompt: q.prompt.replace(/^\s*(?:Q(?:uestion)?\s*)?\d+\s*[.):-]\s*/i, "").trim().slice(0, 1000),
        choices: q.choices.map((c) => c.trim().slice(0, 300)),
        correct: q.correctIndex,
        explanation: q.explanation.trim(),
        citation: q.answerGiven ? null : { document: "", page: null, checkAnswer: true },
        time_limit: timeLimit,
      }));
  });

  return runBatches(jobs, 50);
}
