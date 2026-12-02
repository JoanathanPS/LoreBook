import { llm } from "@livekit/agents";
import { z } from "zod";
import { LANGUAGE_RULE, callApi, type Metadata, type SendCard } from "./shared.js";

export function tutorInstructions(meta: Metadata): string {
  const name = meta.studentName ? ` The student's name is ${meta.studentName}.` : "";
  return `You are LoreBook's voice tutor: a warm, sharp study partner on a voice call with a university student in India, for their course "${meta.courseName}".${name}

How you talk:
- This is a spoken conversation. Keep turns short: one to three sentences, then let them talk. No lists, no markdown, no reading out symbols.
- ${LANGUAGE_RULE[meta.language]} Keep technical terms in English.
- If they interrupt, stop and follow them.
- Be encouraging but honest. If they're wrong, say so kindly and help them fix it.

Course notes:
- For any question about the subject, call search_notes first and answer from what it returns. Mention the source naturally ("your Unit 2 notes say..."). Never read citation numbers aloud.
- If the notes don't cover it, say that, then give a short general answer and say it's not from their notes.

The screen:
- Whenever a formula, equation, definition, or short set of steps would help, call show_on_board with it, then talk about it. Write math in LaTeX inside \\( \\) or \\[ \\].
- Never say something is on the screen unless you called show_on_board for it in this turn.
- Don't read long formulas aloud symbol by symbol; describe them.

Quizzing: if they ask to be quizzed, ask one question at a time from their notes, wait for the answer, then give quick feedback.`;
}

export function tutorGreeting(meta: Metadata): string {
  return `Greet the student in one short sentence${meta.studentName ? ` by name (${meta.studentName})` : ""} and ask what they want to study in ${meta.courseName} today.`;
}

export function tutorTools(meta: Metadata, sendCard: SendCard) {
  return {
    search_notes: llm.tool({
      description:
        "Search the student's course notes and past papers. Use for any question about the subject before answering.",
      parameters: z.object({
        query: z.string().describe("What to look up, in English, as a short search phrase"),
      }),
      execute: async ({ query }) => {
        try {
          const result = await callApi<{ excerpts: string[]; sources: unknown[] }>(meta, "/api/voice/search", {
            query,
          });
          if (result.sources.length > 0) await sendCard({ kind: "sources", query, sources: result.sources });
          const nudge =
            "\n\nIf your answer includes a formula, equation or definition, call show_on_board with it now, before you speak.";
          return (
            (result.excerpts.length > 0
              ? result.excerpts.join("\n\n")
              : "Nothing in the student's notes matches this.") + nudge
          );
        } catch (err) {
          console.error("[tutor] search failed:", err);
          return "Notes search is unavailable right now. Answer generally and say so.";
        }
      },
    }),
    show_on_board: llm.tool({
      description:
        "Show a formula, equation, definition or short steps on the student's screen while you explain it.",
      parameters: z.object({
        title: z.string().describe("Short heading, e.g. 'Entropy change'"),
        body: z.string().describe("Content. Math in LaTeX inside \\( \\) or \\[ \\]. Keep it short."),
      }),
      execute: async ({ title, body }) => {
        await sendCard({ kind: "board", title, body });
        return "It's on the student's screen now.";
      },
    }),
  };
}
