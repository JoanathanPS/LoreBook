import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { enforceQuota } from "@/lib/quota";
import { loadLineMap } from "@/lib/study/line-map";
import { buildExaminerProfile } from "@/lib/study/examiner";

export const maxDuration = 60;

/** Build or rebuild the course's examiner profile from its past papers. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: courseId } = await params;
  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const { data: course } = await supabase.from("courses").select("id").eq("id", courseId).maybeSingle();
  if (!course) return NextResponse.json({ error: "Course not found." }, { status: 404 });

  const limited = await enforceQuota(supabase, "generation");
  if (limited) return limited;

  try {
    const stations = await loadLineMap(supabase, courseId, userId);
    const profile = await buildExaminerProfile(supabase, courseId, userId, stations);
    return NextResponse.json({ profile });
  } catch (err) {
    console.error("[examiner] build failed:", err);
    const message = err instanceof Error && err.message.startsWith("Add a past") ? err.message : "Couldn't read the past papers. Try again.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
