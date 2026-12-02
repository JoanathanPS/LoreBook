/**
 * LoreBook voice agent: tutor and Viva examiner, on Gemini Live (speech to speech).
 *
 * Runs on LiveKit Cloud (`lk agent deploy`), not on Vercel. The web app's
 * /api/voice/token and /api/viva/start routes dispatch it into a room with
 * metadata that includes a signed key; the agent uses that key for the app's
 * callbacks (notes search, viva plan and grading, saving the call).
 *
 * Secrets on LiveKit Cloud: GEMINI_API_KEY (LIVEKIT_* are injected).
 */
import { fileURLToPath } from "node:url";
import { type JobContext, ServerOptions, cli, defineAgent, voice } from "@livekit/agents";
import * as google from "@livekit/agents-plugin-google";
import { AGENT_NAME, CARD_TOPIC, callApi, type Metadata } from "./shared.js";
import { tutorGreeting, tutorInstructions, tutorTools } from "./tutor.js";
import { type VivaPlanResponse, vivaGreeting, vivaInstructions, vivaTools } from "./viva.js";

export default defineAgent({
  entry: async (ctx: JobContext) => {
    const meta = JSON.parse(ctx.job.metadata || "{}") as Metadata;
    if (!meta.sessionId || !meta.voiceKey) {
      console.error("[agent] job without LoreBook metadata; leaving");
      return;
    }
    const mode = meta.mode ?? "tutor";
    const vivaPlan =
      mode === "viva" ? callApi<VivaPlanResponse>(meta, "/api/viva/plan", {}).catch((err) => err as Error) : null;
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
        console.error("[agent] failed to send card:", err);
      }
    };

    // What the student said since the current viva question was asked.
    let answerParts: string[] = [];
    const answerBuffer = {
      take: () => {
        const s = answerParts.join(" ").trim();
        answerParts = [];
        return s;
      },
      reset: () => {
        answerParts = [];
      },
    };

    let finished = false;
    const finish = async () => {
      if (finished) return;
      finished = true;
      try {
        await callApi(
          meta,
          "/api/voice/finish",
          { seconds: Math.round((Date.now() - startedAt) / 1000), turns },
          45_000,
        );
      } catch (err) {
        console.error("[agent] failed to save call:", err);
      }
    };
    ctx.addShutdownCallback(finish);

    let instructions: string;
    let greeting: string;
    let tools: ReturnType<typeof vivaTools> | ReturnType<typeof tutorTools>;
    if (mode === "viva") {
      const plan = await vivaPlan;
      if (!plan || plan instanceof Error || plan.items.length === 0) {
        console.error("[viva] no plan:", plan);
        ctx.shutdown("no viva plan");
        return;
      }
      instructions = vivaInstructions(meta, plan);
      greeting = vivaGreeting(meta);
      tools = vivaTools(meta, plan, sendCard, answerBuffer, () => setTimeout(() => ctx.shutdown("viva ended"), 9_000));
    } else {
      instructions = tutorInstructions(meta);
      greeting = tutorGreeting(meta);
      tools = tutorTools(meta, sendCard);
    }

    const session = new voice.AgentSession({
      llm: new google.beta.realtime.RealtimeModel({
        model: process.env.GEMINI_LIVE_MODEL || "gemini-2.5-flash-native-audio-preview-12-2025",
        apiKey: process.env.GEMINI_API_KEY,
        voice: process.env.GEMINI_LIVE_VOICE || (mode === "viva" ? "Charon" : "Kore"),
        temperature: mode === "viva" ? 0.5 : 0.7,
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
      if (!text) return;
      turns.push({ role: item.role, text });
      if (item.role === "user") answerParts.push(text);
    });

    await session.start({ agent: new voice.Agent({ instructions, tools }), room: ctx.room });
    session.generateReply({ instructions: greeting });

    // Daily limit / viva length: wrap up a little before time, then end the call.
    const warnAt = Math.max(0, meta.maxSeconds - 25) * 1000;
    setTimeout(() => {
      session.generateReply({
        instructions:
          mode === "viva"
            ? "Time is up. Call end_viva now and close in one sentence."
            : "Time's nearly up for today. In one sentence, wrap up and say goodbye.",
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
