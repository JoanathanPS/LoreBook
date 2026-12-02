import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { z } from "zod";
import { withRetry } from "./retry";
import { formatLocation, type GradeCitation, type GradeFeedbackItem } from "@/lib/grade/types";
import { sizeFor, templateBrief, TEMPLATES, type StructureResult } from "@/lib/grade/coach";

const MODEL = groq("openai/gpt-oss-120b");

export const ANSWER_TRANSCRIPTION_PROMPT = `This is a photo of a student's handwritten answer to an exam question.

Transcribe exactly what the student wrote, in reading order:
- Keep their wording, steps, and mistakes. Do NOT correct, complete, or improve anything.
- Write math in LaTeX-ish plain text (e.g. "F = m a", "\\frac{dy}{dx} = 2x").
- Describe any diagram in one bracketed line, e.g. "[diagram: free-body sketch with weight and normal force]".
- Mark unreadable words as [illegible].
- Ignore anything crossed out.

If the image contains no handwriting or answer at all, output exactly: NO_ANSWER_FOUND
Otherwise output only the transcription, with no preamble.`;

export interface RetrievedChunk {
  id: string;
  document_id: string;
  content: string;
  page_ref: number | null;
  timestamp_ref: number | null;
  document_title: string;
  similarity: number;
}

const markingSchema = z.object({
  maxMarks: z
    .number()
    .int()
    .min(1)
    .max(100)
    .describe("Total marks the question is worth. Use the stated value if given, otherwise estimate."),
  awardedMarks: z.number().min(0).max(100).describe("Marks the answer earns overall."),
  summary: z
    .string()
    .max(600)
    .describe("Two or three sentences: overall verdict and the single most important fix."),
  steps: z
    .array(
      z.object({
        step: z.string().max(200).describe("The marking point, e.g. 'States Newton's second law'."),
        verdict: z.enum(["correct", "partial", "missing", "wrong"]),
        marksAwarded: z.number().min(0).max(100),
        marksAvailable: z.number().min(0).max(100),
        explanation: z
          .string()
          .max(600)
          .describe("What the student did or missed, and what the course material says."),
        source: z
          .string()
          .nullable()
          .describe("Excerpt label like 'S3' that backs this point, or null if no excerpt covers it."),
      }),
    )
    .min(1)
    .max(12),
  structure: z
    .object({
      checks: z
        .array(
          z.object({
            part: z.string().max(20).describe("Part id from the expected shape, e.g. 'definition'."),
            status: z.enum(["done", "weak", "missing", "not-needed"]),
            note: z.string().max(200).describe("One short line on this part of the layout."),
          }),
        )
        .max(10),
      tip: z.string().max(240).describe("The single layout change that would earn the most extra marks."),
    })
    .describe("How the answer is laid out against the expected shape for its marks."),
});

export interface MarkingResult {
  maxMarks: number;
  awardedMarks: number;
  summary: string;
  feedback: GradeFeedbackItem[];
  /** Items removed because they cited an excerpt label that was never provided. */
  droppedItems: number;
  structure: StructureResult;
}

function label(i: number): string {
  return `S${i + 1}`;
}

/**
 * Marks a transcribed answer step by step against retrieved course chunks.
 * Citations are resolved from our own retrieval results: the model only
 * picks an excerpt label, and any label we did not hand it is discarded.
 */
export async function markAnswer(params: {
  question: string;
  transcript: string;
  chunks: RetrievedChunk[];
  maxMarks?: number;
  /** Examiner profile lines (professor model), from examinerBrief(). */
  examiner?: string;
}): Promise<MarkingResult> {
  const { question, transcript, chunks } = params;

  const excerpts = chunks.length
    ? chunks
        .map((c, i) => {
          const loc = formatLocation(c.page_ref, c.timestamp_ref);
          return `[${label(i)}] (${c.document_title}${loc ? `, ${loc}` : ""})\n${c.content}`;
        })
        .join("\n\n")
    : "No course material was retrieved for this question.";

  const size = sizeFor(params.maxMarks);
  const shape = params.maxMarks
    ? templateBrief(size)
    : `${templateBrief("short")}\n\n${templateBrief("medium")}\n\n${templateBrief("long")}\n(Use the shape that matches your maxMarks: 2-3 short, 4-7 medium, 8+ long.)`;

  const marksLine = params.maxMarks
    ? `The question is worth ${params.maxMarks} marks. maxMarks must be ${params.maxMarks}.`
    : "The mark allocation is not given; estimate a sensible total (usually 2-20).";

  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema: markingSchema,
        system: `You are a strict but fair university examiner marking a student's handwritten answer.

Mark like a real mark scheme: break the ideal answer into marking points (definitions, key steps, correct result, units, justification), then judge each point against what the student actually wrote.
- verdict "correct": point fully made. "partial": right idea but incomplete or with a slip. "missing": not attempted. "wrong": attempted but incorrect.
- marksAwarded for a step must not exceed its marksAvailable; the step marksAvailable should add up to maxMarks.
- Base what counts as correct on the course material excerpts. For each step set "source" to the label of the excerpt that supports it (e.g. "S2"), or null if none of the excerpts cover it. Never make up a label.
- The transcript comes from handwriting recognition; ignore obvious OCR noise but do not give credit for things that are not there.
- Speak to the student directly ("you"). Be specific and brief.
- ${marksLine}
- Write math as \\( ... \\) inline or \\[ ... \\] for display.
- Also coach the layout: in "structure", check each part of the expected shape below against the answer (done / weak / missing, or not-needed for an optional part the topic doesn't call for), and give one layout tip. Layout feedback does not change the marks above.

${shape}${
          params.examiner
            ? `\n\nThis course's examiner, learned from their past papers. Mark the way they do (their marks split, what they reward and deduct):\n${params.examiner}`
            : ""
        }`,
        prompt: `Question:\n${question}\n\nStudent's answer (transcribed):\n${transcript}\n\nCourse material excerpts:\n${excerpts}`,
      }),
    { label: "Groq (grading)", maxAttempts: 3 },
  );

  const byLabel = new Map<string, RetrievedChunk>(chunks.map((c, i) => [label(i), c]));

  let droppedItems = 0;
  const feedback: GradeFeedbackItem[] = [];
  for (const s of object.steps) {
    let citation: GradeCitation | null = null;
    const ref = s.source?.replace(/[​-‍﻿\s]/g, "").replace(/^\[|\]$/g, "").toUpperCase() || null;
    if (ref) {
      const chunk = byLabel.get(ref);
      if (!chunk) {
        droppedItems += 1;
        continue;
      }
      citation = {
        chunkId: chunk.id,
        documentId: chunk.document_id,
        documentTitle: chunk.document_title,
        pageRef: chunk.page_ref,
        timestampRef: chunk.timestamp_ref == null ? null : Number(chunk.timestamp_ref),
      };
    }
    const marksAvailable = Math.max(0, s.marksAvailable);
    feedback.push({
      step: s.step,
      verdict: s.verdict,
      marksAvailable,
      marksAwarded: Math.min(Math.max(0, s.marksAwarded), marksAvailable),
      explanation: s.explanation,
      citation,
    });
  }

  const maxMarks = params.maxMarks ?? object.maxMarks;
  const awardedMarks = Math.min(Math.max(0, object.awardedMarks), maxMarks);

  // Labels come from our template, not the model; unknown part ids are dropped.
  const finalSize = sizeFor(maxMarks);
  const structure: StructureResult = {
    size: finalSize,
    checks: TEMPLATES[finalSize].parts.map((p) => {
      const c = object.structure.checks.find((x) => x.part.trim().toLowerCase() === p.id);
      return {
        part: p.id,
        label: p.label,
        status: c?.status ?? (p.optional ? "not-needed" : "missing"),
        note: c?.note ?? (p.optional ? "" : "Not found in your answer."),
      };
    }),
    tip: object.structure.tip,
  };

  return { maxMarks, awardedMarks, summary: object.summary, feedback, droppedItems, structure };
}
