import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { voiceKeyFromRequest } from "@/lib/voice/session-key";
import { gradeVivaAnswer } from "@/lib/viva/ai";
import type { RubricPoint, VivaPlan, VivaStyle } from "@/lib/viva/types";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * The examiner agent sends each answer here. We grade it against the
 * question's rubric (server-side, consistent), store the turn, and tell the
 * examiner what to do next: probe, harder follow-up, or move on.
 */
export async function POST(request: Request) {
  const claims = voiceKeyFromRequest(request);
  if (!claims) return NextResponse.json({ error: "Bad voice key" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as {
    planId?: string;
    kind?: string;
    question?: string;
    answer?: string;
  };
  const kind = body.kind === "probe" || body.kind === "harder" ? body.kind : "main";

  const admin = createAdminClient();
  const { data: viva } = await admin
    .from("viva_sessions")
    .select("id, style, plan")
    .eq("voice_session_id", claims.sid)
    .eq("user_id", claims.uid)
    .maybeSingle();
  if (!viva) return NextResponse.json({ error: "Viva not found" }, { status: 404 });

  const plan = viva.plan as VivaPlan;
  const item = plan.items.find((i) => i.id === body.planId);
  if (!item) return NextResponse.json({ error: `Unknown question id; use one of ${plan.items.map((i) => i.id).join(", ")}` }, { status: 400 });

  const question = (body.question?.trim() || (kind === "probe" ? item.probe : kind === "harder" ? item.harder : item.question)).slice(0, 1000);
  // Follow-ups are graded against the same rubric, scaled down: they're a
  // second chance (probe) or a stretch (harder), not a whole new question.
  const rubric: RubricPoint[] = kind === "main" ? item.rubric : item.rubric.map((r) => ({ ...r, marks: Math.max(1, Math.round(r.marks / 2)) }));
  const answer = (body.answer ?? "").slice(0, 6000);

  let evaluation;
  try {
    evaluation = await gradeVivaAnswer({ question, rubric, answer, style: viva.style as VivaStyle, kind });
  } catch (err) {
    console.error("[viva] grading failed:", err);
    return NextResponse.json({ next: "next", remark: "Okay, let's move on.", error: "grading failed" });
  }

  const { count } = await admin.from("viva_turns").select("id", { count: "exact", head: true }).eq("viva_id", viva.id);
  const { error } = await admin.from("viva_turns").insert({
    viva_id: viva.id,
    seq: (count ?? 0) + 1,
    plan_id: item.id,
    kind,
    question,
    rubric,
    answer,
    evaluation,
    score: evaluation.score,
    max_score: evaluation.max,
  });
  if (error) console.error("[viva] failed to save turn:", error.message);

  return NextResponse.json({
    verdict: evaluation.verdict,
    score: evaluation.score,
    max: evaluation.max,
    missed: evaluation.missed,
    next: evaluation.next,
    remark: evaluation.remark,
    followUp: evaluation.next === "probe" ? item.probe : evaluation.next === "harder" ? item.harder : null,
  });
}
