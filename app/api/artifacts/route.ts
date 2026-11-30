import { NextResponse } from "next/server";
import { enforceQuota } from "@/lib/quota";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { generateArtifact, type ArtifactKind } from "@/lib/study/generate-artifact";

export const maxDuration = 60;

export async function POST(request: Request) {
  const body = await request.json();
  const { courseId, courseName, kind, documentId, topic, threadId } = body as {
    courseId: string;
    courseName: string;
    kind: ArtifactKind;
    documentId?: string;
    topic?: string;
    /** When made from a chat, the result is also saved into that thread. */
    threadId?: string;
  };

  if (!courseId || !courseName || !kind) {
    return NextResponse.json({ error: "Missing courseId, courseName, or kind" }, { status: 400 });
  }

  const supabase = await createClient();
  const limited = await enforceQuota(supabase, "generation");
  if (limited) return limited;

  try {
    const cleanTopic = typeof topic === "string" ? topic.trim().slice(0, 300) : undefined;
    const id = await generateArtifact({ courseId, courseName, kind, documentId, topic: cleanTopic || undefined });
    const { data: made } = await supabase.from("study_artifacts").select("title").eq("id", id).maybeSingle();
    const title = (made?.title as string | undefined) ?? "Study material";

    if (threadId) {
      const userId = await requireUserId(supabase);
      if (userId) {
        await supabase.from("chat_messages").insert({
          course_id: courseId,
          user_id: userId,
          thread_id: threadId,
          role: "assistant",
          content: `Made ${title}.`,
          metadata: { artifact: { id, kind, title } },
        });
      }
    }
    return NextResponse.json({ id, title });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Generation failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
