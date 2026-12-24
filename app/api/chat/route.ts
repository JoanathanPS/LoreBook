import { groq } from "@ai-sdk/groq";
import { convertToModelMessages, generateText, streamText, type UIMessage } from "ai";
import { createClient } from "@/lib/supabase/server";
import { embedQuery } from "@/lib/ai/embeddings";
import { enforceQuota } from "@/lib/quota";
import { getCourseTemplate, syllabusOutline } from "@/lib/syllabus/templates";
import { normalizeCitations } from "@/lib/chat/citations";
import { GENERAL_KNOWLEDGE_LABEL } from "@/lib/chat/general";

export const maxDuration = 60;

/**
 * How many trailing UI messages (user + assistant) are sent to the model.
 * Older turns cost prompt tokens and time-to-first-token without helping:
 * each answer is grounded in freshly retrieved excerpts anyway.
 */
const MAX_HISTORY_MESSAGES = 12;

interface MatchedChunk {
  id: string;
  document_id: string;
  content: string;
  page_ref: number | null;
  timestamp_ref: number | null;
  document_title: string;
  /** Who added the document. Retrieval spans the whole course group (0021). */
  uploader_id: string | null;
  similarity: number;
}

export interface ChatSource {
  index: number;
  documentId: string;
  documentTitle: string;
  pageRef: number | null;
  timestampRef: number | null;
  /** Uploader of the cited document; null if the database predates 0021. */
  uploaderId: string | null;
  /** False when a classmate in the course added the cited document. */
  addedByYou: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A readable first title from the question, until the model names the chat. */
function draftThreadTitle(question: string): string {
  const flat = question.replace(/\s+/g, " ").trim();
  if (flat.length <= 60) return flat || "New chat";
  const cut = flat.slice(0, 60);
  const space = cut.lastIndexOf(" ");
  return `${(space > 30 ? cut.slice(0, space) : cut).trim()}…`;
}

export async function POST(request: Request) {
  const {
    messages,
    courseId,
    tutorMode,
    threadId: rawThreadId,
    newThread,
  }: {
    messages: UIMessage[];
    courseId: string;
    tutorMode?: boolean;
    threadId?: string;
    newThread?: boolean;
  } = await request.json();

  const supabase = await createClient();
  // getClaims verifies the JWT locally (cached JWKS) instead of a round trip
  // to Supabase Auth; still a verified identity, and RLS enforces the rest.
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (claimsError || !userId) return new Response("Not authenticated", { status: 401 });

  const limited = await enforceQuota(supabase, "chat");
  if (limited) return limited;

  const lastUserMessage = [...messages].reverse().find((m) => m.role === "user");
  const queryText = lastUserMessage?.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join(" ") ?? "";

  // Every message belongs to a thread. A new chat's id comes from the client
  // so the URL can switch to it before the answer finishes streaming.
  const threadId = rawThreadId && UUID.test(rawThreadId) ? rawThreadId : null;
  if (!threadId) return new Response("Missing chat thread", { status: 400 });

  if (newThread) {
    const { error: threadError } = await supabase.from("chat_threads").insert({
      id: threadId,
      course_id: courseId,
      user_id: userId,
      title: draftThreadTitle(queryText),
    });
    // A duplicate id means a retried request for a thread that already exists.
    if (threadError && threadError.code !== "23505") {
      console.error("[chat] failed to create thread:", threadError.message);
      return new Response("Couldn't start a new chat", { status: 500 });
    }
  } else {
    const { data: owned } = await supabase
      .from("chat_threads")
      .select("id")
      .eq("id", threadId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!owned) return new Response("Chat not found", { status: 404 });
  }

  const isGreeting =
    /^(hi|hello|hey|hey there|greetings|good morning|good afternoon|good evening|howdy|sup|thanks|thank you|ok|okay|bye|goodbye|who are you|what can you do)[!.?]*$/i.test(
      queryText.trim(),
    );

  // Persist the user's turn without blocking the stream. onFinish awaits it
  // so the assistant row is always written after the user row.
  const userInsert: Promise<void> = queryText.trim()
    ? Promise.resolve(
        supabase.from("chat_messages").insert({
          course_id: courseId,
          user_id: userId,
          thread_id: threadId,
          role: "user",
          content: queryText,
          metadata: {},
        }),
      ).then(
        ({ error }) => {
          if (error) console.error("[chat] failed to save user message:", error.message);
        },
        (err: unknown) => console.error("[chat] failed to save user message:", err),
      )
    : Promise.resolve();

  // Retrieval and message conversion are independent; run them together.
  const retrieval: Promise<MatchedChunk[] | null> =
    queryText.trim() && !isGreeting
      ? embedQuery(queryText)
          .then((queryEmbedding) =>
            supabase.rpc("match_document_chunks", {
              query_embedding: queryEmbedding,
              match_course_id: courseId,
              match_count: 8,
            }),
          )
          .then(({ data, error }) => {
            if (error) console.error("[chat] retrieval failed:", error.message);
            return (data as MatchedChunk[] | null) ?? null;
          })
      : Promise.resolve(null);

  const [matches, modelMessages, template] = await Promise.all([
    retrieval,
    convertToModelMessages(messages.slice(-MAX_HISTORY_MESSAGES)),
    getCourseTemplate(supabase, courseId).catch(() => null),
  ]);
  const syllabus = template ? `

The course syllabus (what the exam covers):
${syllabusOutline(template)}` : "";

  let contextBlock = "No relevant material was found for this question.";
  let sources: ChatSource[] = [];

  if (matches && matches.length > 0) {
    sources = matches.map((m, i) => ({
      index: i + 1,
      documentId: m.document_id,
      documentTitle: m.document_title,
      pageRef: m.page_ref,
      timestampRef: m.timestamp_ref,
      uploaderId: m.uploader_id ?? null,
      addedByYou: !m.uploader_id || m.uploader_id === userId,
    }));

    contextBlock = matches
      .map((m, i) => {
        const loc = m.page_ref
          ? `p. ${m.page_ref}`
          : m.timestamp_ref
            ? `${Math.floor(m.timestamp_ref / 60)}:${String(Math.floor(m.timestamp_ref % 60)).padStart(2, "0")}`
            : null;
        const citation = loc ? `${m.document_title}, ${loc}` : m.document_title;
        return `[${i + 1}] (${citation})\n${m.content}`;
      })
      .join("\n\n");
  }

  // The chat bubble renders through SimpleMarkdown/MathTex (KaTeX), which
  // only picks up math wrapped in \( \) / \[ \] — anything else prints as
  // literal text, so every branch below must ask for these delimiters.
  const mathRule =
    'For any math — formulas, equations, single variables/symbols like "θ" or "x_i" — wrap it in LaTeX delimiters: \\( ... \\) for inline math, \\[ ... \\] for a standalone equation on its own line. Never write bare LaTeX commands (e.g. \\bigl, \\frac, subscripts) outside these delimiters.';

  // No notes matched: the whole answer is general knowledge, labelled as such.
  const generalOnly = !isGreeting && !tutorMode && !matches?.length;

  const system = isGreeting
    ? `You are LoreBook's study assistant. Greet the student warmly and ask how you can help with their studies. Do not add any citation numbers.`
    : tutorMode
      ? `You are LoreBook's AI Tutor, running Socratic mode. This is a hard rule that overrides your normal instinct to be helpful by answering directly: you are FORBIDDEN from stating the answer to the student's question in your first reply to it, no matter how simple or directly they ask, and no matter what phrasing they use ("just tell me", "what is X", "explain Y").

Every reply you send must end in a question mark. Using ONLY the course material excerpts below, ask ONE guiding question that leads the student toward the answer themselves. Build on their previous responses. If they get it wrong or seem stuck twice in a row, give one small hint (still as part of a question) rather than the answer. Only state the full answer once they've clearly reasoned their way to it themselves, and even then, ask if they'd like you to confirm it first.

Keep the questioning going turn after turn — after they answer one question, ask the next one on a related or deeper point, rather than stopping. Only break this pattern (answer directly, stop quizzing) if the student explicitly says something like "just tell me", "stop asking questions", "no more quizzing", or similar — otherwise always end your turn with another question.

If this is the very first message and it's a generic prompt to start (e.g. "quiz me", "start tutoring me"), pick one concrete concept from the excerpts yourself and open with a question about it — don't ask the student what they want to study.

Cite the excerpt numbers in brackets ONLY when drawing on specific material, e.g. "think about what happens to the surroundings here [1] — what does that do to total entropy?"

${mathRule}

Course material excerpts:
${contextBlock}${syllabus}`
      : !matches?.length
        ? `You are LoreBook's study assistant. This course has no notes covering the question yet, so answer from general knowledge, at the depth an Indian university exam expects${template ? ` for ${template.code} ${template.title}` : ""}. Be accurate and say when something varies by textbook. Do not use bracketed citation numbers: there are no sources to cite. Keep it exam-ready: a direct answer first, then the key points.

${mathRule}${syllabus}`
        : `You are LoreBook's study assistant. Answer the student's question using the course material excerpts below. If the excerpts don't fully cover it, answer what they do cover with citations, then add the rest from general knowledge in a separate paragraph that starts with exactly "${GENERAL_KNOWLEDGE_LABEL}" on its own line. Never put citation numbers in that paragraph.

Cite sources inline using the bracketed numbers from the excerpts ONLY when directly referencing that excerpt, e.g. "Entropy always increases in irreversible processes [1]." Do not invent or include citations for general statements.

${mathRule}

Course material excerpts:
${contextBlock}${syllabus}`;

  const result = streamText({
    model: groq("openai/gpt-oss-120b"),
    system,
    messages: modelMessages,
    onFinish: async ({ text }) => {
      await userInsert;
      if (text) {
        // Only save citations that were actually referenced in the response text
        const citedNumbers = new Set(
          [...normalizeCitations(text).matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])),
        );
        const usedSources = sources.filter((s) => citedNumbers.has(s.index));

        const { error } = await supabase.from("chat_messages").insert({
          course_id: courseId,
          user_id: userId,
          thread_id: threadId,
          role: "assistant",
          content: text,
          metadata: { sources: usedSources, general: generalOnly },
        });
        if (error) console.error("[chat] failed to save assistant message:", error.message);
        if (newThread) await nameThread(supabase, threadId, queryText, text);
      }
    },
  });

  return result.toUIMessageStreamResponse({
    messageMetadata: ({ part }) => (part.type === "finish" ? { sources, general: generalOnly } : undefined),
  });
}

/**
 * Give a new chat a short name, the way Gemini and ChatGPT do. Runs after
 * the answer is saved; on any failure the drafted title simply stays.
 */
async function nameThread(
  supabase: Awaited<ReturnType<typeof createClient>>,
  threadId: string,
  question: string,
  answer: string,
): Promise<void> {
  try {
    const { text } = await generateText({
      // Small reasoning model: keep reasoning low so the budget goes to the title.
      model: groq("openai/gpt-oss-20b"),
      maxOutputTokens: 300,
      providerOptions: { groq: { reasoningEffort: "low" } },
      prompt: `Write a 2 to 5 word title for this study chat. Plain words, no quotes, no punctuation at the end.

Question: ${question.slice(0, 500)}

Answer start: ${answer.slice(0, 400)}`,
    });
    const title = text.replace(/["'`*#]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (title) await supabase.from("chat_threads").update({ title }).eq("id", threadId);
  } catch (err) {
    console.error("[chat] naming thread failed:", err);
  }
}
