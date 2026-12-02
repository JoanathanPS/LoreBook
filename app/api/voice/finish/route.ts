import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { voiceKeyFromRequest } from "@/lib/voice/session-key";
import { MAX_CALL_SECONDS } from "@/lib/voice/limits";
import { buildVivaReport } from "@/lib/viva/server";

export const runtime = "nodejs";
export const maxDuration = 60;

interface Turn {
  role: "user" | "assistant";
  text: string;
}

/**
 * Called by the voice agent when a call ends: records how long it ran (for
 * the daily limit) and saves the transcript as a chat thread, so the student
 * finds it next to their text chats.
 */
export async function POST(request: Request) {
  const claims = voiceKeyFromRequest(request);
  if (!claims) return NextResponse.json({ error: "Bad voice key" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { seconds?: number; turns?: Turn[] };
  const seconds = Math.max(0, Math.min(Math.round(Number(body.seconds) || 0), MAX_CALL_SECONDS + 60));
  const turns = (body.turns ?? [])
    .filter((t) => (t.role === "user" || t.role === "assistant") && typeof t.text === "string" && t.text.trim())
    .slice(0, 400)
    .map((t) => ({ role: t.role, text: t.text.trim().slice(0, 4000) }));

  const admin = createAdminClient();
  const { data: session } = await admin
    .from("voice_sessions")
    .select("id, ended_at, mode")
    .eq("id", claims.sid)
    .eq("user_id", claims.uid)
    .maybeSingle();
  if (!session) return NextResponse.json({ error: "Session not found" }, { status: 404 });
  if (session.ended_at) return NextResponse.json({ ok: true, already: true });

  let threadId: string | null = null;
  if (turns.length > 0) {
    const firstUser = turns.find((t) => t.role === "user")?.text ?? "Voice chat";
    const flat = firstUser.replace(/\s+/g, " ");
    const title = `${session.mode === "viva" ? "Viva" : "Voice"}: ${flat.length > 50 ? `${flat.slice(0, 50).trim()}…` : flat}`;
    const { data: thread, error } = await admin
      .from("chat_threads")
      .insert({ course_id: claims.cid, user_id: claims.uid, title })
      .select("id")
      .single();
    if (error) console.error("[voice] failed to save thread:", error.message);
    threadId = thread?.id ?? null;

    if (threadId) {
      const base = Date.now() - turns.length * 1000;
      const { error: msgError } = await admin.from("chat_messages").insert(
        turns.map((t, i) => ({
          course_id: claims.cid,
          user_id: claims.uid,
          thread_id: threadId,
          role: t.role,
          content: t.text,
          metadata: { voice: true },
          // Keep the spoken order when several rows share a timestamp.
          created_at: new Date(base + i * 1000).toISOString(),
        })),
      );
      if (msgError) console.error("[voice] failed to save transcript:", msgError.message);
    }
  }

  await admin
    .from("voice_sessions")
    .update({ ended_at: new Date().toISOString(), seconds, thread_id: threadId })
    .eq("id", claims.sid);

  if (session.mode === "viva") {
    const { data: viva } = await admin
      .from("viva_sessions")
      .select("id")
      .eq("voice_session_id", claims.sid)
      .maybeSingle();
    if (viva) await buildVivaReport(admin, viva.id as string);
  }

  return NextResponse.json({ ok: true, threadId });
}
