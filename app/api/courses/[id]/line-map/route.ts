import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { enforceQuota } from "@/lib/quota";
import { buildLineMap } from "@/lib/study/line-map";

export const maxDuration = 60;

/** Build or rebuild this course's line map for the signed-in student. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: courseId } = await params;
  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const limited = await enforceQuota(supabase, "generation");
  if (limited) return limited;

  try {
    await buildLineMap(supabase, courseId, userId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[line-map] build failed:", err);
    const message = err instanceof Error ? err.message : "Couldn't draw the line map.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
