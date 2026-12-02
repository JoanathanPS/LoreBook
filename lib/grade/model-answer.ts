import type { SupabaseClient } from "@supabase/supabase-js";
import { groq } from "@ai-sdk/groq";
import { generateText } from "ai";
import { withRetry } from "@/lib/ai/retry";
import { embedQuery } from "@/lib/ai/embeddings";
import { examinerBrief, type ExaminerProfile } from "@/lib/study/examiner";
import { sizeFor, templateBrief, TEMPLATES } from "./coach";
import { formatLocation } from "./types";

const MODEL = groq("openai/gpt-oss-120b");
const RETRIEVAL_COUNT = 6;

export interface ModelAnswerSource {
  label: string;
  documentId: string;
  documentTitle: string;
  location: string | null;
  pageRef: number | null;
}

export interface ModelAnswer {
  answer: string;
  size: keyof typeof TEMPLATES;
  sources: ModelAnswerSource[];
}

/**
 * A full-marks answer to the question in the shape this mark value needs,
 * written only from the course's own material and cited [S1], [S2]…
 */
export async function writeModelAnswer(
  supabase: SupabaseClient,
  courseId: string,
  question: string,
  marks: number | null,
  examiner?: ExaminerProfile | null,
): Promise<ModelAnswer> {
  const embedding = await embedQuery(question, { maxRetries: 1, maxWaitMs: 5_000 });
  const { data } = await supabase.rpc("match_document_chunks", {
    query_embedding: embedding,
    match_course_id: courseId,
    match_count: RETRIEVAL_COUNT,
  });
  const chunks = (data ?? []) as Array<{
    document_id: string;
    document_title: string;
    content: string;
    page_ref: number | null;
    timestamp_ref: number | null;
  }>;
  if (!chunks.length) throw new Error("Your course material doesn't cover this question yet.");

  const size = sizeFor(marks);
  const sources: ModelAnswerSource[] = chunks.map((c, i) => ({
    label: `S${i + 1}`,
    documentId: c.document_id,
    documentTitle: c.document_title,
    location: formatLocation(c.page_ref, c.timestamp_ref),
    pageRef: c.page_ref,
  }));
  const excerpts = chunks
    .map((c, i) => `[S${i + 1}] (${c.document_title}${sources[i].location ? `, ${sources[i].location}` : ""})\n${c.content.slice(0, 1200)}`)
    .join("\n\n");
  const brief = examinerBrief(examiner);

  const { text } = await withRetry(
    () =>
      generateText({
        model: MODEL,
        system: `You write model exam answers for Indian university students: the answer a topper would write to score full marks.
${templateBrief(size)}
Rules:
- Use only facts from the excerpts. Cite the excerpt after each fact like [S2]. Never cite a label you weren't given.
- Use the parts above as short markdown headings (### Definition, ### Diagram, ...). Skip optional parts that don't apply.
- For a diagram, write one line in brackets saying exactly what to draw and label, e.g. "[Draw: block diagram of ... with labels A, B, C]".
- Write math as \\( ... \\) inline or \\[ ... \\] for display.
- Match the length to the marks. No preamble, no "Here is".${brief ? `\n\n${brief}\nWrite it the way this examiner rewards.` : ""}`,
        prompt: `Question${marks ? ` (${marks} marks)` : ""}:\n${question}\n\nCourse material excerpts:\n${excerpts}`,
      }),
    { label: "Model answer", maxAttempts: 2 },
  );

  // The model sometimes wraps labels in zero-width spaces ("[​S2​]"); normalise first.
  const answer = text
    .replace(/[​-‍﻿]/g, "")
    .replace(/\[\s*S\s*(\d+)\s*\]/g, "[S$1]")
    .trim();
  // Keep only sources the answer actually cites.
  const cited = new Set([...answer.matchAll(/\[S(\d+)\]/g)].map((m) => `S${m[1]}`));
  return { answer, size, sources: sources.filter((s) => cited.has(s.label)) };
}
