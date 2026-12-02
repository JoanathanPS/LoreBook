import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { enforceQuota } from "@/lib/quota";
import { loadLineMap } from "@/lib/study/line-map";
import { buildForecast } from "@/lib/study/forecast";
import { generateMockPaper } from "@/lib/study/mock-paper";
import { loadExaminer } from "@/lib/study/examiner";

export const maxDuration = 60;

/** A 5-question mock paper on the forecast's most likely topics. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: courseId } = await params;
  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const limited = await enforceQuota(supabase, "generation");
  if (limited) return limited;

  const [{ data: course }, stations, examiner] = await Promise.all([
    supabase.from("courses").select("id, name").eq("id", courseId).maybeSingle(),
    loadLineMap(supabase, courseId, userId),
    loadExaminer(supabase, courseId),
  ]);
  if (!course) return NextResponse.json({ error: "Course not found." }, { status: 404 });
  if (!stations.length) return NextResponse.json({ error: "Draw the line map first." }, { status: 400 });

  // Most likely topics first, so the paper looks like the real thing.
  const ranked = buildForecast(stations, 1, examiner.profile ? examiner.paperCount : 0, examiner.profile).rows
    .slice()
    .sort((a, b) => b.likelihood - a.likelihood)
    .map((r) => ({ id: r.station.id, name: r.station.name, description: r.station.description }));

  try {
    const questions = await generateMockPaper(supabase, courseId, course.name, ranked, examiner.profile);
    return NextResponse.json({ questions });
  } catch (err) {
    console.error("[mock-paper] failed:", err);
    return NextResponse.json({ error: "Couldn't write the mock paper. Try again." }, { status: 500 });
  }
}
