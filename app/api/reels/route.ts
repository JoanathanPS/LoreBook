import { NextResponse } from "next/server";
import { enforceQuota } from "@/lib/quota";
import { createClient } from "@/lib/supabase/server";
import { generateReelArtifact } from "@/lib/study/generate-reel";

export const maxDuration = 60;

export async function POST(request: Request) {
  const { courseId, courseName, topic } = (await request.json()) as {
    courseId: string;
    courseName: string;
    topic?: string;
  };

  if (!courseId || !courseName) {
    return NextResponse.json({ error: "Missing courseId or courseName" }, { status: 400 });
  }

  const supabase = await createClient();
  const limited = await enforceQuota(supabase, "generation");
  if (limited) return limited;

  try {
    const id = await generateReelArtifact({ courseId, courseName, topic });
    return NextResponse.json({ id });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Generation failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
