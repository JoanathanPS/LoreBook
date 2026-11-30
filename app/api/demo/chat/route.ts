import { groq } from "@ai-sdk/groq";
import { convertToModelMessages, streamText, type UIMessage } from "ai";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { embedQuery } from "@/lib/ai/embeddings";
import { DEMO_COOKIE, DEMO_DAILY_CAP, DEMO_QUESTIONS, demoVisitor, loadDemoSettings } from "@/lib/demo";

export const maxDuration = 60;

interface DemoChunk {
  document_id: string;
  content: string;
  page_ref: number | null;
  timestamp_ref: number | null;
  document_title: string;
}

/**
 * Signed-out chat over the sample course. Each call spends one of the
 * visitor's daily demo questions; the count is enforced in Postgres.
 */
export async function POST(request: Request) {
  const demo = await loadDemoSettings();
  if (!demo) return NextResponse.json({ error: "The demo isn't set up yet." }, { status: 503 });

  const { messages }: { messages: UIMessage[] } = await request.json();
  const last = [...messages].reverse().find((m) => m.role === "user");
  const question = (last?.parts ?? [])
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join(" ")
    .trim()
    .slice(0, 500);
  if (!question) return NextResponse.json({ error: "Ask a question first." }, { status: 400 });

  const admin = createAdminClient();
  const { visitor, ipHash, isNew } = await demoVisitor();
  const { data: left, error } = await admin.rpc("consume_demo_question", {
    p_visitor: visitor,
    p_ip_hash: ipHash,
    p_per_visitor: DEMO_QUESTIONS,
    p_daily_cap: DEMO_DAILY_CAP,
  });
  if (error) {
    console.error("[demo] quota check failed:", error.message);
    return NextResponse.json({ error: "The demo is resting. Sign up free to keep going." }, { status: 503 });
  }
  if (left === -1 || left === -2) {
    return NextResponse.json(
      {
        error:
          left === -1
            ? "That's your 2 free questions for today. Sign up free to keep going, with your own material."
            : "The demo is busy today. Sign up free to keep going.",
        signup: true,
      },
      { status: 429 },
    );
  }

  let context = "No relevant material was found.";
  let sources: Array<{ index: number; documentTitle: string; pageRef: number | null }> = [];
  try {
    const embedding = await embedQuery(question);
    const { data } = await admin.rpc("match_demo_chunks", { query_embedding: embedding, match_count: 6 });
    const chunks = (data ?? []) as DemoChunk[];
    if (chunks.length) {
      sources = chunks.map((c, i) => ({ index: i + 1, documentTitle: c.document_title, pageRef: c.page_ref }));
      context = chunks
        .map((c, i) => `[${i + 1}] (${c.document_title}${c.page_ref ? `, p. ${c.page_ref}` : ""})\n${c.content}`)
        .join("\n\n");
    }
  } catch (err) {
    console.error("[demo] retrieval failed:", err);
  }

  const result = streamText({
    model: groq("openai/gpt-oss-120b"),
    maxOutputTokens: 700,
    system: `You are LoreBook's study assistant, answering a visitor trying the ${demo.courseName} sample course. Answer using ONLY the excerpts below; if they don't cover it, say so plainly. Keep it under 180 words. Cite excerpts inline with bracketed numbers like [1] only where you use them. Wrap math in \( \) or \[ \].\n\nExcerpts:\n${context}`,
    messages: await convertToModelMessages(messages.slice(-4)),
  });

  const response = result.toUIMessageStreamResponse({
    messageMetadata: ({ part }) => (part.type === "finish" ? { sources, questionsLeft: left } : undefined),
  });
  if (isNew) {
    response.headers.append(
      "Set-Cookie",
      `${DEMO_COOKIE}=${visitor}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure`,
    );
  }
  return response;
}
