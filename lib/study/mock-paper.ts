import type { SupabaseClient } from "@supabase/supabase-js";
import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { z } from "zod";
import { withRetry } from "@/lib/ai/retry";
import { embedQuery } from "@/lib/ai/embeddings";
import { examinerBrief, type ExaminerProfile } from "./examiner";

const MODEL = groq("openai/gpt-oss-120b");

export interface MockSource {
  n: number;
  documentId: string;
  documentTitle: string;
  pageRef: number | null;
}

export interface MockQuestion {
  id: string;
  stationId: string;
  topic: string;
  question: string;
  marks: number;
  /** Marking points, one mark each; kept server-side style but sent to the client for self-check. */
  markScheme: string[];
  sources: MockSource[];
}

const paperSchema = z.object({
  questions: z
    .array(
      z.object({
        topicIndex: z.number().int().min(0).describe("Index of the topic this question tests."),
        question: z.string().max(500).describe("An exam-style question. Use \\( \\) for math."),
        marks: z.number().int().min(2).max(10),
        markScheme: z.array(z.string().max(200)).min(2).max(8).describe("One line per mark a marker would look for."),
        excerptNumbers: z.array(z.number().int()).max(3).describe("Excerpt numbers the question is based on."),
      }),
    )
    .min(3)
    .max(6),
});

/**
 * A short mock exam on the most likely topics, written from the course's own
 * material so every question points back to the pages it came from.
 */
export async function generateMockPaper(
  supabase: SupabaseClient,
  courseId: string,
  courseName: string,
  topics: Array<{ id: string; name: string; description: string }>,
  examiner?: ExaminerProfile | null,
): Promise<MockQuestion[]> {
  const brief = examinerBrief(examiner);
  const picked = topics.slice(0, 5);
  const excerpts: Array<MockSource & { content: string; topicIndex: number }> = [];

  await Promise.all(
    picked.map(async (t, topicIndex) => {
      try {
        const embedding = await embedQuery(`${t.name}: ${t.description}`);
        const { data } = await supabase.rpc("match_document_chunks", {
          query_embedding: embedding,
          match_course_id: courseId,
          match_count: 2,
        });
        for (const m of (data ?? []) as Array<{
          document_id: string;
          document_title: string;
          page_ref: number | null;
          content: string;
        }>) {
          excerpts.push({
            n: 0,
            topicIndex,
            documentId: m.document_id,
            documentTitle: m.document_title,
            pageRef: m.page_ref,
            content: m.content.slice(0, 900),
          });
        }
      } catch (err) {
        console.error("[mock-paper] retrieval failed:", err);
      }
    }),
  );
  excerpts.forEach((e, i) => (e.n = i + 1));

  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema: paperSchema,
        system:
          "You write university mock exam papers. Base every question on the excerpts only. Mix recall, explanation and application. Mark schemes must be specific enough to mark against." +
          (brief
            ? " An examiner profile is given: write the paper the way THIS examiner does (same marks per question, question styles, command words and phrasing), and build the mark schemes around their marking habits."
            : ""),
        prompt: `Course: ${courseName}\n\n${brief ? `${brief}\n\n` : ""}Topics:\n${picked.map((t, i) => `${i}. ${t.name}: ${t.description}`).join("\n")}\n\nExcerpts:\n${excerpts
          .map((e) => `[${e.n}] (topic ${e.topicIndex}, ${e.documentTitle}${e.pageRef ? ` p. ${e.pageRef}` : ""})\n${e.content}`)
          .join("\n\n")}\n\nWrite ${Math.min(5, picked.length)} questions, one per topic where possible.`,
      }),
    { label: `Mock paper (${courseName})` },
  );

  return object.questions.map((q, i) => {
    const topic = picked[Math.min(q.topicIndex, picked.length - 1)];
    const sources = q.excerptNumbers
      .map((n) => excerpts.find((e) => e.n === n))
      .filter((e): e is (typeof excerpts)[number] => !!e)
      .map(({ n, documentId, documentTitle, pageRef }) => ({ n, documentId, documentTitle, pageRef }));
    return {
      id: `q${i + 1}`,
      stationId: topic.id,
      topic: topic.name,
      question: q.question,
      marks: q.marks,
      markScheme: q.markScheme,
      sources,
    };
  });
}

const markSchema = z.object({
  awarded: z.number().int().min(0),
  feedback: z.string().max(400).describe("Two or three plain sentences: what earned marks, what was missing."),
  hit: z.array(z.boolean()).describe("For each mark-scheme line, whether the answer earned it."),
});

/** Marks one typed answer against its mark scheme. */
export async function markAnswer(
  q: Pick<MockQuestion, "question" | "marks" | "markScheme">,
  answer: string,
  examiner?: ExaminerProfile | null,
) {
  const brief = examinerBrief(examiner);
  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema: markSchema,
        system:
          "You are a fair university examiner. Award marks strictly by the mark scheme. Be encouraging but honest. Never award more than the question's marks." +
          (brief ? `\n\nMark the way this course's examiner does:\n${brief}` : ""),
        prompt: `Question (${q.marks} marks): ${q.question}\n\nMark scheme:\n${q.markScheme
          .map((m, i) => `${i + 1}. ${m}`)
          .join("\n")}\n\nStudent answer:\n${answer.slice(0, 4000)}`,
      }),
    { label: "Mock paper marking" },
  );
  return { ...object, awarded: Math.min(object.awarded, q.marks) };
}
