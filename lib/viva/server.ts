import type { SupabaseClient } from "@supabase/supabase-js";
import { embedQuery } from "@/lib/ai/embeddings";
import type { VoiceSource } from "@/lib/voice/types";
import { fillerStats, writeVivaSummary, type PlanChunk } from "./ai";
import type { TurnEvaluation, VivaPlan, VivaReport, VivaStyle } from "./types";

interface ChunkRow {
  document_id: string;
  content: string;
  page_ref: number | null;
  timestamp_ref: number | null;
  document_title: string;
}

/**
 * Excerpts to draft viva questions from. With a focus: the closest matches.
 * Without: an even spread over the course's notes, so the viva covers more
 * than the first chapter. Caller must already have checked course access.
 */
export async function planExcerpts(
  admin: SupabaseClient,
  params: { courseId: string; userId: string; focus: string | null; want: number },
): Promise<{ chunks: PlanChunk[]; sources: VoiceSource[] }> {
  let rows: ChunkRow[] = [];

  if (params.focus) {
    const embedding = await embedQuery(params.focus);
    const { data } = await admin.rpc("match_document_chunks_for_user", {
      query_embedding: embedding,
      match_course_id: params.courseId,
      match_user_id: params.userId,
      match_count: Math.min(16, params.want * 2 + 4),
    });
    rows = (data as ChunkRow[] | null) ?? [];
  }

  if (rows.length < 4) {
    const { data: docs } = await admin
      .from("documents")
      .select("id, title")
      .eq("course_id", params.courseId)
      .eq("status", "ready")
      .limit(50);
    const titles = new Map((docs ?? []).map((d) => [d.id as string, d.title as string]));
    if (titles.size > 0) {
      const { data: chunks } = await admin
        .from("document_chunks")
        .select("document_id, content, page_ref, timestamp_ref, chunk_index")
        .in("document_id", [...titles.keys()])
        .order("document_id")
        .order("chunk_index")
        .limit(600);
      const all = chunks ?? [];
      const take = Math.min(all.length, Math.max(8, params.want * 3));
      const step = all.length / Math.max(take, 1);
      for (let i = 0; i < take; i++) {
        const c = all[Math.floor(i * step)];
        rows.push({
          document_id: c.document_id as string,
          content: c.content as string,
          page_ref: c.page_ref as number | null,
          timestamp_ref: c.timestamp_ref as number | null,
          document_title: titles.get(c.document_id as string) ?? "Notes",
        });
      }
    }
  }

  return {
    chunks: rows.map((r) => ({ content: r.content.slice(0, 1800), documentTitle: r.document_title, pageRef: r.page_ref })),
    sources: rows.map((r, i) => ({
      index: i + 1,
      documentId: r.document_id,
      documentTitle: r.document_title,
      pageRef: r.page_ref,
      timestampRef: r.timestamp_ref,
    })),
  };
}

interface TurnRow {
  plan_id: string;
  kind: string;
  question: string;
  answer: string;
  evaluation: TurnEvaluation | null;
  score: number | null;
  max_score: number | null;
}

/** Write the report card for a finished viva. Safe to call twice. */
export async function buildVivaReport(admin: SupabaseClient, vivaId: string): Promise<void> {
  const { data: viva } = await admin
    .from("viva_sessions")
    .select("id, style, plan, status")
    .eq("id", vivaId)
    .maybeSingle();
  if (!viva || viva.status === "done") return;
  const plan = (viva.plan ?? { items: [], sources: [] }) as VivaPlan;
  const { data: turnRows } = await admin
    .from("viva_turns")
    .select("plan_id, kind, question, answer, evaluation, score, max_score")
    .eq("viva_id", vivaId)
    .order("seq");
  const turns = (turnRows ?? []) as TurnRow[];

  const topicOf = (planId: string) => plan.items.find((p) => p.id === planId)?.topic ?? "General";
  const byTopic = new Map<string, { score: number; max: number }>();
  for (const t of turns) {
    const k = topicOf(t.plan_id);
    const cur = byTopic.get(k) ?? { score: 0, max: 0 };
    cur.score += Number(t.score ?? 0);
    cur.max += Number(t.max_score ?? 0);
    byTopic.set(k, cur);
  }
  const score = turns.reduce((s, t) => s + Number(t.score ?? 0), 0);
  const max = turns.reduce((s, t) => s + Number(t.max_score ?? 0), 0);

  let words: Pick<VivaReport, "summary" | "strongest" | "weakest" | "practise"> = {
    summary: turns.length ? "" : "The viva ended before any answers were graded.",
    strongest: [],
    weakest: [],
    practise: [],
  };
  if (turns.length > 0) {
    try {
      words = await writeVivaSummary({
        style: viva.style as VivaStyle,
        turns: turns.map((t) => ({
          topic: topicOf(t.plan_id),
          question: t.question,
          answer: t.answer,
          score: Number(t.score ?? 0),
          max: Number(t.max_score ?? 0),
          missed: t.evaluation?.missed ?? [],
        })),
      });
    } catch (err) {
      console.error("[viva] summary failed:", err);
    }
  }

  const report: VivaReport = {
    score,
    max,
    ...words,
    topics: [...byTopic.entries()].map(([topic, v]) => ({ topic, ...v })),
    claims: turns.flatMap((t) => (t.evaluation?.claims ?? []).map((c) => ({ ...c, topic: topicOf(t.plan_id) }))),
    speech: fillerStats(turns.map((t) => t.answer)),
  };

  await admin
    .from("viva_sessions")
    .update({ report, score, max_score: max, status: "done", ended_at: new Date().toISOString() })
    .eq("id", vivaId);
}
