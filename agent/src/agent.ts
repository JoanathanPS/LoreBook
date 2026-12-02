/**
 * LoreBook voice tutor: a LiveKit agent on Gemini Live (speech to speech).
 *
 * Runs on LiveKit Cloud (`lk agent deploy`), not on Vercel. The web app's
 * /api/voice/token route dispatches it into a room with metadata that
 * includes a signed key; the agent uses that key to search the student's
 * course notes (/api/voice/search) and to save the call (/api/voice/finish).
 *
 * Secrets on LiveKit Cloud: GEMINI_API_KEY (LIVEKIT_* are injected).
 */
import { fileURLToPath } from "node:url";
import { type JobContext, ServerOptions, cli, defineAgent, llm, voice } from "@livekit/agents";
import * as google from "@livekit/agents-plugin-google";
import { z } from "zod";

// Keep in step with lib/voice/types.ts in the web app.
const AGENT_NAME = "lorebook-tutor";
const CARD_TOPIC = "lorebook.card";

interface Metadata {
  sessionId: string;
  courseName: string;
  studentName: string | null;
  language: "auto" | "en" | "ta" | "hi";
  maxSeconds: number;
  apiBase: string;
  voiceKey: string;
}

const LANGUAGE_RULE: Record<Metadata["language"], string> = {
  auto: "Reply in the language the student speaks: English, Tamil, Hindi, or a mix (Tanglish/Hinglish). Match their mix.",
  en: "Speak English (Indian English is fine).",
  ta: "Speak Tamil. Code-mixing with English is fine; keep technical terms in English.",
  hi: "Speak Hindi. Code-mixing with English is fine; keep technical terms in English.",
};

function instructions(meta: Metadata): string {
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

async function callApi<T>(meta: Metadata, path: string, body: unknown): Promise<T> {
  const res = await fetch(`${meta.apiBase}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${meta.voiceKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return (await res.json()) as T;
}

export default defineAgent({
  entry: async (ctx: JobContext) => {
    const meta = JSON.parse(ctx.job.metadata || "{}") as Metadata;
    if (!meta.sessionId || !meta.voiceKey) {
      console.error("[tutor] job without LoreBook metadata; leaving");
      return;
    }
    await ctx.connect();
    const startedAt = Date.now();
    const turns: Array<{ role: "user" | "assistant"; text: string }> = [];
    let cardSeq = 0;

    const sendCard = async (card: Record<string, unknown>) => {
      try {
        await ctx.room.localParticipant?.sendText(JSON.stringify({ id: `c${++cardSeq}`, ...card }), {
          topic: CARD_TOPIC,
        });
      } catch (err) {
        console.error("[tutor] failed to send card:", err);
      }
    };

    const tools = {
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

    const session = new voice.AgentSession({
      llm: new google.beta.realtime.RealtimeModel({
        model: process.env.GEMINI_LIVE_MODEL || "gemini-2.5-flash-native-audio-preview-12-2025",
        apiKey: process.env.GEMINI_API_KEY,
        voice: process.env.GEMINI_LIVE_VOICE || "Kore",
        temperature: 0.7,
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      }),
      // Gemini detects turns server-side; no local VAD model needed.
      vad: null,
      turnDetection: "realtime_llm",
    });

    session.on(voice.AgentSessionEventTypes.ConversationItemAdded, (ev) => {
      const item = ev.item;
      if (item.type !== "message") return;
      if (item.role !== "user" && item.role !== "assistant") return;
      const text = item.textContent?.trim();
      if (text) turns.push({ role: item.role, text });
    });

    let finished = false;
    const finish = async () => {
      if (finished) return;
      finished = true;
      try {
        await callApi(meta, "/api/voice/finish", {
          seconds: Math.round((Date.now() - startedAt) / 1000),
          turns,
        });
      } catch (err) {
        console.error("[tutor] failed to save call:", err);
      }
    };
    ctx.addShutdownCallback(finish);

    await session.start({
      agent: new voice.Agent({ instructions: instructions(meta), tools }),
      room: ctx.room,
    });

    session.generateReply({
      instructions: `Greet the student in one short sentence${meta.studentName ? ` by name (${meta.studentName})` : ""} and ask what they want to study in ${meta.courseName} today.`,
    });

    // Daily limit: wrap up a little before time, then end the call.
    const warnAt = Math.max(0, meta.maxSeconds - 20) * 1000;
    setTimeout(() => {
      session.generateReply({
        instructions: "Time's nearly up for today. In one sentence, wrap up and say goodbye.",
      });
      setTimeout(() => ctx.shutdown("time limit"), 15_000);
    }, warnAt);

    // End when the student leaves.
    ctx.room.on("participantDisconnected", () => {
      if (ctx.room.remoteParticipants.size === 0) ctx.shutdown("student left");
    });
  },
});

cli.runApp(
  new ServerOptions({
    agent: fileURLToPath(import.meta.url),
    agentName: AGENT_NAME,
    // Free-plan machines are small; give a job process time to boot.
    initializeProcessTimeout: 30_000,
  }),
);
