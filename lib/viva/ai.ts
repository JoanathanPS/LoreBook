import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { z } from "zod";
import { withRetry } from "@/lib/ai/retry";
import type {
  RubricPoint,
  ShakyClaim,
  TurnEvaluation,
  VivaPlanItem,
  VivaReport,
  VivaStyle,
} from "./types";

const MODEL = groq("openai/gpt-oss-120b");

export interface PlanChunk {
  content: string;
  documentTitle: string;
  pageRef: number | null;
}

function excerptBlock(chunks: PlanChunk[]): string {
  return chunks
    .map((c, i) => `[S${i + 1}] (${c.documentTitle}${c.pageRef ? `, p. ${c.pageRef}` : ""})\n${c.content}`)
    .join("\n\n");
}

function sourceIndex(label: string | null | undefined, count: number): number | null {
  const m = label?.match(/^S(\d+)$/i);
  if (!m) return null;
  const i = Number(m[1]) - 1;
  return i >= 0 && i < count ? i : null;
}

const STYLE_BRIEF: Record<VivaStyle, string> = {
  friendly: "a friendly internal examiner: clear, encouraging questions that build from basics to understanding",
  strict: "a strict external examiner: precise questions that test real understanding, definitions, derivations and why",
  rapid: "a rapid-fire viva: short, crisp questions that can be answered in one or two sentences",
};

const planSchema = z.object({
  questions: z.array(
    z.object({
      topic: z.string().describe("Short topic name, under 6 words"),
      question: z.string().describe("The spoken question, natural for a viva. No LaTeX."),
      rubric: z
        .array(
          z.object({
            text: z.string().describe("One point a full answer must make"),
            marks: z.number().describe("1 to 5"),
            source: z.string().nullable().describe('Excerpt label like "S3" that supports this point, or null'),
          }),
        )
        .describe("1 to 5 points"),
      probe: z.string().describe("Easier follow-up to ask if the answer is weak (a hint-like simpler question)"),
      harder: z.string().describe("Harder follow-up to ask if the answer is strong (why/what-if/apply)"),
    }),
  ),
});

/** Draft the viva's questions and a rubric for each, from the course notes. */
export async function draftVivaPlan(params: {
  chunks: PlanChunk[];
  count: number;
  style: VivaStyle;
  focus: string | null;
  examiner?: string;
}): Promise<VivaPlanItem[]> {
  const { chunks, count, style } = params;
  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema: planSchema,
        system: `You prepare an oral exam (viva) for a university student in India, run by ${STYLE_BRIEF[style]}.

Write ${count} questions from the course material excerpts below${params.focus ? `, focused on: ${params.focus}` : ", spread across different topics"}.
- Questions are spoken aloud: no symbols or LaTeX, say formulas in words.
- Order them from easier to harder.
- For each question write a rubric: the 1-5 points a full answer must make, with marks, each tied to the excerpt label that supports it (or null).
- Write one easier probe and one harder follow-up per question.
- Only ask about what the excerpts cover.${params.examiner ? `\n\nThis course's examiner, learned from past papers:\n${params.examiner}` : ""}`,
        prompt: `Course material excerpts:\n${excerptBlock(chunks)}`,
      }),
    { label: "Groq (viva plan)" },
  );

  return object.questions.slice(0, count).map((q, i) => {
    const rubric: RubricPoint[] = q.rubric.slice(0, 5).map((r) => ({
      text: r.text,
      marks: Math.min(5, Math.max(1, Math.round(r.marks) || 1)),
      source: sourceIndex(r.source, chunks.length),
    }));
    return {
      id: `q${i + 1}`,
      topic: q.topic,
      question: q.question,
      marks: rubric.reduce((s, r) => s + r.marks, 0),
      rubric,
      probe: q.probe,
      harder: q.harder,
    };
  });
}

const gradeSchema = z.object({
  pointsMet: z
    .array(z.object({ index: z.number(), credit: z.enum(["full", "half", "none"]) }))
    .describe("For each rubric point (1-based index), how much the answer earned"),
  claims: z
    .array(
      z.object({
        quote: z.string().describe("The student's wrong or shaky words, quoted closely"),
        correction: z.string().describe("What is actually right, one sentence"),
        point: z.number().nullable().describe("Rubric point index this relates to, or null"),
      }),
    )
    .describe("At most 3"),
  remark: z
    .string()
    .describe(
      "A brief neutral acknowledgement the examiner may say before moving on, in their style, under 12 words (e.g. 'Okay.', 'Noted, let's go a bit deeper.'). Never state the correct answer, never list what was missed, never judge the student overall. No LaTeX.",
    ),
});

/** Grade one spoken answer against its rubric. */
export async function gradeVivaAnswer(params: {
  question: string;
  rubric: RubricPoint[];
  answer: string;
  style: VivaStyle;
  kind: "main" | "probe" | "harder";
}): Promise<TurnEvaluation> {
  const { rubric } = params;
  const max = rubric.reduce((s, r) => s + r.marks, 0);
  const answer = params.answer.trim();
  if (!answer) {
    return {
      verdict: "weak",
      score: 0,
      max,
      hit: [],
      missed: rubric.map((r) => r.text),
      claims: [],
      next: params.kind === "main" ? "probe" : "next",
      remark: "Let's try it another way.",
    };
  }

  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema: gradeSchema,
        system: `You grade one spoken answer in a university viva, like ${STYLE_BRIEF[params.style]}.
The answer is a speech transcript: ignore filler words and transcription slips, and give credit for correct ideas said in plain words. Do not give credit for things not said.
Claims: only list factual statements the student made that are wrong or shaky, quoted closely. "I don't know", vague answers and things left out are not claims (leave claims empty; the missed rubric points cover them).`,
        prompt: `Question: ${params.question}

Rubric:
${rubric.map((r, i) => `${i + 1}. (${r.marks} marks) ${r.text}`).join("\n")}

Student's answer (transcript):
${answer}`,
      }),
    { label: "Groq (viva grade)" },
  );

  const credit = new Map(object.pointsMet.map((p) => [Math.round(p.index), p.credit]));
  let score = 0;
  const hit: string[] = [];
  const missed: string[] = [];
  rubric.forEach((r, i) => {
    const c = credit.get(i + 1) ?? "none";
    if (c === "full") {
      score += r.marks;
      hit.push(r.text);
    } else if (c === "half") {
      score += r.marks / 2;
      hit.push(`${r.text} (partly)`);
    } else {
      missed.push(r.text);
    }
  });
  const ratio = max > 0 ? score / max : 0;
  const verdict = ratio >= 0.75 ? "strong" : ratio >= 0.4 ? "partial" : "weak";
  const claims: ShakyClaim[] = object.claims.slice(0, 3).map((c) => ({
    quote: c.quote,
    correction: c.correction,
    source: c.point && rubric[Math.round(c.point) - 1] ? rubric[Math.round(c.point) - 1].source : null,
  }));
  // Follow-ups only after a planned question; a follow-up's answer moves on.
  const next = params.kind !== "main" ? "next" : verdict === "strong" ? "harder" : verdict === "weak" ? "probe" : "next";
  return { verdict, score, max, hit, missed, claims, next, remark: object.remark };
}

const FILLERS = ["umm", "um", "uh", "uhh", "hmm", "like", "basically", "actually", "you know", "so yeah"];

export function fillerStats(answers: string[]): VivaReport["speech"] {
  const fillerWords: Record<string, number> = {};
  let fillers = 0;
  let words = 0;
  for (const a of answers) {
    const text = ` ${a.toLowerCase().replace(/[^a-z\s']/g, " ")} `;
    words += text.split(/\s+/).filter(Boolean).length;
    for (const f of FILLERS) {
      const n = text.split(` ${f} `).length - 1;
      if (n > 0) {
        fillerWords[f] = (fillerWords[f] ?? 0) + n;
        fillers += n;
      }
    }
  }
  return { fillers, fillerWords, words, answers: answers.length };
}

const reportSchema = z.object({
  summary: z.string().describe("Two or three sentences to the student: how it went, honestly and kindly"),
  strongest: z.array(z.string()).describe("Up to 3 concepts they clearly understand"),
  weakest: z.array(z.string()).describe("Up to 3 concepts they need to fix"),
  practise: z.array(z.string()).describe("Exactly three specific things to practise next"),
});

/** Overall words for the report card; scores and claims are computed, not generated. */
export async function writeVivaSummary(params: {
  style: VivaStyle;
  turns: { topic: string; question: string; answer: string; score: number; max: number; missed: string[] }[];
}): Promise<Pick<VivaReport, "summary" | "strongest" | "weakest" | "practise">> {
  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema: reportSchema,
        system: `You write the report card after a university viva, as ${STYLE_BRIEF[params.style]}. Speak to the student ("you"). Be specific to their answers.`,
        prompt: params.turns
          .map(
            (t, i) =>
              `${i + 1}. [${t.topic}] Q: ${t.question}\nA: ${t.answer || "(no answer)"}\nScore ${t.score}/${t.max}. Missed: ${t.missed.join("; ") || "nothing"}`,
          )
          .join("\n\n"),
      }),
    { label: "Groq (viva report)" },
  );
  return {
    summary: object.summary,
    strongest: object.strongest.slice(0, 3),
    weakest: object.weakest.slice(0, 3),
    practise: object.practise.slice(0, 3),
  };
}
