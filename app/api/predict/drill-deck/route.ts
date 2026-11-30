import { NextResponse } from "next/server";
import { enforceQuota } from "@/lib/quota";
import { createClient } from "@/lib/supabase/server";
import { generateDrillDeck } from "@/lib/study/generate-drill-deck";

export const maxDuration = 60;

export async function POST(request: Request) {
  const { courseId, courseName, focusConcepts } = (await request.json()) as {
    courseId: string;
    courseName: string;
    focusConcepts: string[];
  };

  if (!courseId || !courseName || !focusConcepts?.length) {
    return NextResponse.json({ error: "Missing courseId, courseName, or focusConcepts" }, { status: 400 });
  }

  const supabase = await createClient();
  const limited = await enforceQuota(supabase, "generation");
  if (limited) return limited;

  try {
    const id = await generateDrillDeck({ courseId, courseName, focusConcepts });
    return NextResponse.json({ id });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Generation failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
