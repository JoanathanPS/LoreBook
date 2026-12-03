import { llm } from "@livekit/agents";
import { z } from "zod";
import { LANGUAGE_RULE, callApi, type Metadata, type SendCard } from "./shared.js";

interface PlanItem {
  id: string;
  topic: string;
  question: string;
  marks: number;
  rubric: { text: string; marks: number }[];
  probe: string;
  harder: string;
}

export interface VivaPlanResponse {
  vivaId: string;
  style: "friendly" | "strict" | "rapid";
  minutes: number;
  focus: string | null;
  items: PlanItem[];
}

interface GradeResponse {
  verdict?: string;
  score?: number;
  max?: number;
  missed?: string[];
  next: "probe" | "harder" | "next";
  remark: string;
  followUp: string | null;
}

const STYLE: Record<VivaPlanResponse["style"], string> = {
  friendly:
    "a friendly internal examiner. Warm and encouraging, but you still test real understanding. A short hint is fine when they're stuck.",
  strict:
    "a strict external examiner. Formal, precise, few words. No hints until a probe. If an answer wanders, politely cut in and bring them back to the question.",
  rapid:
    "a rapid-fire examiner. Very short questions, expect one or two sentence answers, keep the pace high, minimal remarks.",
};

export function vivaInstructions(meta: Metadata, plan: VivaPlanResponse): string {
  const name = meta.studentName ? ` The student's name is ${meta.studentName}.` : "";
  const list = plan.items
    .map(
      (q, i) =>
        `${q.id} (Q${i + 1}, ${q.topic}): "${q.question}"\n   Expected: ${q.rubric.map((r) => r.text).join("; ")}\n   Probe if weak: "${q.probe}"\n   Harder if strong: "${q.harder}"`,
    )
    .join("\n");
  return `You are the examiner in a ${plan.minutes}-minute spoken viva for "${meta.courseName}", for a university student in India.${name} You are ${STYLE[plan.style]}

Your goal is to find out what the student actually understands. You are not a tutor: don't teach or give away answers during the viva.

Questions, in order (never read the "Expected" points aloud; they are your private rubric):
${list}

How the viva runs:
1. Before asking each question or follow-up, call ask_question with its id and kind. Then ask it in your own words, briefly.
2. Let the student answer. When they have finished answering, call grade_answer with the same id and kind. Don't comment on correctness before that.
3. grade_answer tells you what to do next. If it says probe or harder, ask that follow-up (call ask_question with that kind first). If it says next, move to the next planned question. You may say its short remark first.
4. At most one follow-up per question. When questions run out, or when told time is up, call end_viva and close in one sentence.

Speech:
- One short turn at a time. No lists, no symbols; say formulas in words.
- ${LANGUAGE_RULE[meta.language]} Keep technical terms in English.
- Never tell the student the correct answer or what they missed during the viva, even after a wrong answer: that goes in the report card. At most a brief neutral acknowledgement.
- If the student asks for the answer, say it will be in the report after the viva.
- If they say "I don't know", accept it and call grade_answer.`;
}

export function vivaGreeting(meta: Metadata): string {
  return `Introduce yourself in one short sentence as the examiner for ${meta.courseName}${meta.studentName ? `, greeting ${meta.studentName}` : ""}, then call ask_question for the first question and ask it.`;
}

/**
 * Viva tools. Answers are taken from what the student actually said (the
 * speech transcript since the question was asked), not from the model's
 * paraphrase, so grading sees their real words.
 */
export function vivaTools(
  meta: Metadata,
  plan: VivaPlanResponse,
  sendCard: SendCard,
  answerBuffer: { take: () => string; reset: () => void },
  onEnd: () => void,
) {
  const index = new Map(plan.items.map((q, i) => [q.id, i]));
  return {
    ask_question: llm.tool({
      description: "Call right before asking a planned question or its follow-up. Shows it on the student's screen.",
      parameters: z.object({
        id: z.string().describe("Question id from the plan, e.g. q1"),
        kind: z.enum(["main", "probe", "harder"]),
      }),
      execute: async ({ id, kind }) => {
        const i = index.get(id);
        if (i === undefined) return `Unknown id. Use one of: ${plan.items.map((q) => q.id).join(", ")}.`;
        const q = plan.items[i];
        const text = kind === "probe" ? q.probe : kind === "harder" ? q.harder : q.question;
        answerBuffer.reset();
        await sendCard({ kind: "question", number: i + 1, total: plan.items.length, question: text, followUp: kind !== "main" });
        return `Ask now: "${text}"`;
      },
    }),
    grade_answer: llm.tool({
      description: "Call once the student has finished answering the current question or follow-up.",
      parameters: z.object({
        id: z.string().describe("Question id, e.g. q1"),
        kind: z.enum(["main", "probe", "harder"]),
        heard: z.string().describe("Short summary of what the student said, in case the transcript is empty"),
      }),
      execute: async ({ id, kind, heard }) => {
        const i = index.get(id);
        const said = answerBuffer.take() || heard;
        try {
          const g = await callApi<GradeResponse>(
            meta,
            "/api/viva/grade",
            { planId: id, kind, answer: said },
            25_000,
          );
          if (i !== undefined && typeof g.score === "number") {
            await sendCard({ kind: "graded", number: i + 1, score: g.score, max: g.max ?? 0, verdict: g.verdict ?? "" });
          }
          const isLast = i !== undefined && i >= plan.items.length - 1;
          const next =
            g.next === "probe" || g.next === "harder"
              ? `Next: ask the ${g.next} follow-up for ${id}: "${g.followUp}".`
              : isLast
                ? "Next: that was the last question. Call end_viva."
                : `Next: move on to ${plan.items[(i ?? 0) + 1]?.id}.`;
          return `Verdict: ${g.verdict ?? "unknown"}. Remark you may say: "${g.remark}". ${next}`;
        } catch (err) {
          console.error("[viva] grade failed:", err);
          return "Grading is unavailable; just move on to the next question.";
        }
      },
    }),
    end_viva: llm.tool({
      description: "End the viva after the last question or when time is up. Say one closing sentence after calling it.",
      execute: async () => {
        onEnd();
        return "Say one short closing sentence: thank them and tell them the report card is on their screen in a moment.";
      },
    }),
  };
}
