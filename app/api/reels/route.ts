import { NextResponse } from "next/server";
import { enforceQuota } from "@/lib/quota";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { generateReelArtifact } from "@/lib/study/generate-reel";

export const maxDuration = 60;

export async function POST(request: Request) {
  const { courseId, courseName, topic, threadId } = (await request.json()) as {
    courseId: string;
    courseName: string;
    topic?: string;
    /** When made from a chat, the reel is also saved into that thread. */
    threadId?: string;
  };

  if (!courseId || !courseName) {
    return NextResponse.json({ error: "Missing courseId or courseName" }, { status: 400 });
  }

  const supabase = await createClient();
  const limited = await enforceQuota(supabase, "generation");
  if (limited) return limited;

  try {
    const cleanTopic = typeof topic === "string" ? topic.trim().slice(0, 120) || undefined : undefined;
    const id = await generateReelArtifact({ courseId, courseName, topic: cleanTopic });
    const { data: made } = await supabase.from("study_artifacts").select("title").eq("id", id).maybeSingle();
    const title = (made?.title as string | undefined) ?? "Reel";

    if (threadId) {
      const userId = await requireUserId(supabase);
      if (userId) {
        await supabase.from("chat_messages").insert({
          course_id: courseId,
          user_id: userId,
          thread_id: threadId,
          role: "assistant",
          content: `Made a reel: ${title}.`,
          metadata: { artifact: { id, kind: "reel", title } },
        });
      }
    }
    return NextResponse.json({ id, title });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Generation failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
