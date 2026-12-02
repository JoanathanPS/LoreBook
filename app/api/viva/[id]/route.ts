import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUser } from "@/lib/supabase/session-user";
import { buildVivaReport } from "@/lib/viva/server";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Student actions on their own viva:
 *   { action: "feedback", turnId, userScore, feedback }  "this grade was unfair"
 *   { action: "consent", consent }                        change training consent
 *   { action: "finish" }                                  write the report if the agent never did
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  // RLS: only the owner can read their viva.
  const { data: viva } = await supabase.from("viva_sessions").select("id, status, created_at").eq("id", id).maybeSingle();
  if (!viva) return NextResponse.json({ error: "Viva not found" }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    turnId?: string;
    userScore?: number;
    feedback?: string;
    consent?: boolean;
  };
  const admin = createAdminClient();

  if (body.action === "feedback") {
    const { data: turn } = await admin
      .from("viva_turns")
      .select("id, max_score")
      .eq("id", body.turnId ?? "")
      .eq("viva_id", id)
      .maybeSingle();
    if (!turn) return NextResponse.json({ error: "Answer not found" }, { status: 404 });
    const max = Number(turn.max_score ?? 0);
    const score = Number(body.userScore);
    if (!Number.isFinite(score) || score < 0 || score > max) {
      return NextResponse.json({ error: `Score must be between 0 and ${max}.` }, { status: 400 });
    }
    await admin
      .from("viva_turns")
      .update({ user_score: score, user_feedback: body.feedback?.trim().slice(0, 1000) || null })
      .eq("id", turn.id);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "consent") {
    await admin.from("viva_sessions").update({ consent_training: body.consent === true }).eq("id", id);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "finish") {
    // The agent writes the report when the call ends; this is the fallback
    // for a call that dropped without the agent reporting back.
    if (viva.status !== "done") await buildVivaReport(admin, id);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
