import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { embedQuery } from "@/lib/ai/embeddings";
import { voiceKeyFromRequest } from "@/lib/voice/session-key";
import type { VoiceSource } from "@/lib/voice/types";

export const runtime = "nodejs";
export const maxDuration = 20;

interface MatchedChunk {
  document_id: string;
  content: string;
  page_ref: number | null;
  timestamp_ref: number | null;
  document_title: string;
}

/**
 * Course-notes search for the voice agent. Called from LiveKit Cloud with the
 * session's signed key, so it searches as that user in that course only.
 */
export async function POST(request: Request) {
  const claims = voiceKeyFromRequest(request);
  if (!claims) return NextResponse.json({ error: "Bad voice key" }, { status: 401 });

  const { query } = (await request.json().catch(() => ({}))) as { query?: string };
  const q = query?.trim().slice(0, 500);
  if (!q) return NextResponse.json({ excerpts: [], sources: [] });

  const embedding = await embedQuery(q);
  const { data, error } = await createAdminClient().rpc("match_document_chunks_for_user", {
    query_embedding: embedding,
    match_course_id: claims.cid,
    match_user_id: claims.uid,
    match_count: 5,
  });
  if (error) {
    console.error("[voice] search failed:", error.message);
    return NextResponse.json({ error: "Search failed" }, { status: 500 });
  }

  const matches = (data as MatchedChunk[] | null) ?? [];
  const sources: VoiceSource[] = matches.map((m, i) => ({
    index: i + 1,
    documentId: m.document_id,
    documentTitle: m.document_title,
    pageRef: m.page_ref,
    timestampRef: m.timestamp_ref,
  }));
  const excerpts = matches.map((m, i) => {
    const loc = m.page_ref ? `, p. ${m.page_ref}` : "";
    return `[${i + 1}] (${m.document_title}${loc})\n${m.content}`;
  });

  return NextResponse.json({ excerpts, sources });
}
