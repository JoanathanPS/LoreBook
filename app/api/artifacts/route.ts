import { NextResponse } from "next/server";
import { enforceQuota } from "@/lib/quota";
import { createClient } from "@/lib/supabase/server";
import { generateArtifact, type ArtifactKind } from "@/lib/study/generate-artifact";

export const maxDuration = 60;

export async function POST(request: Request) {
  const body = await request.json();
  const { courseId, courseName, kind, documentId } = body as {
    courseId: string;
    courseName: string;
    kind: ArtifactKind;
    documentId?: string;
  };

  if (!courseId || !courseName || !kind) {
    return NextResponse.json({ error: "Missing courseId, courseName, or kind" }, { status: 400 });
  }

  const supabase = await createClient();
  const limited = await enforceQuota(supabase, "generation");
  if (limited) return limited;

  try {
    const id = await generateArtifact({ courseId, courseName, kind, documentId });
    return NextResponse.json({ id });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Generation failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
