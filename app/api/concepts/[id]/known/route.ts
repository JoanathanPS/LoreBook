import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";

/** "Mark as known": sets the student's mastery of a topic to 0.9 (or back to 0.5 with {known:false}). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { known = true } = (await request.json().catch(() => ({}))) as { known?: boolean };
  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const { error } = await supabase
    .from("mastery_scores")
    .upsert(
      { user_id: userId, concept_id: id, score: known ? 0.9 : 0.5, updated_at: new Date().toISOString() },
      { onConflict: "user_id,concept_id" },
    );
  if (error) return NextResponse.json({ error: "Couldn't save that." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
