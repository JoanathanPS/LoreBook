import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { voiceKeyFromRequest } from "@/lib/voice/session-key";
import type { VivaPlan } from "@/lib/viva/types";

export const runtime = "nodejs";

/** The examiner agent fetches its question plan (with rubrics) at the start of the call. */
export async function POST(request: Request) {
  const claims = voiceKeyFromRequest(request);
  if (!claims) return NextResponse.json({ error: "Bad voice key" }, { status: 401 });

  const { data: viva } = await createAdminClient()
    .from("viva_sessions")
    .select("id, style, minutes, focus, plan")
    .eq("voice_session_id", claims.sid)
    .eq("user_id", claims.uid)
    .maybeSingle();
  if (!viva) return NextResponse.json({ error: "Viva not found" }, { status: 404 });

  const plan = viva.plan as VivaPlan;
  return NextResponse.json({
    vivaId: viva.id,
    style: viva.style,
    minutes: viva.minutes,
    focus: viva.focus,
    items: plan.items,
  });
}
