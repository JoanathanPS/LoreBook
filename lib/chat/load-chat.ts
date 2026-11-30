import { notFound } from "next/navigation";
import type { UIMessage } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Newest messages a thread opens with; older ones stay in the database. */
const HISTORY_LIMIT = 100;

export interface ChatPageData {
  course: {
    id: string;
    name: string;
    documents: { id: string; title: string; status: string; type: string }[];
  };
  concepts: { id: string; name: string }[];
  thread: { id: string; title: string } | null;
  messages: UIMessage[];
}

/** Course, concepts and (for an existing chat) the thread's history, in parallel. */
export async function loadChat(
  supabase: SupabaseClient,
  courseId: string,
  threadId: string | null,
): Promise<ChatPageData> {
  const [courseRes, conceptsRes, threadRes, messagesRes] = await Promise.all([
    supabase
      .from("courses")
      .select("id, name, documents(id, title, status, type)")
      .eq("id", courseId)
      .single(),
    supabase.from("concepts").select("id, name").eq("course_id", courseId).limit(30),
    threadId
      ? supabase.from("chat_threads").select("id, title, course_id").eq("id", threadId).maybeSingle()
      : Promise.resolve({ data: null }),
    threadId
      ? supabase
          .from("chat_messages")
          .select("id, role, content, metadata, created_at")
          .eq("thread_id", threadId)
          .order("created_at", { ascending: false })
          .limit(HISTORY_LIMIT)
      : Promise.resolve({ data: [] }),
  ]);

  const course = courseRes.data as ChatPageData["course"] | null;
  if (!course) notFound();
  const thread = threadRes.data as { id: string; title: string; course_id: string } | null;
  if (threadId && (!thread || thread.course_id !== courseId)) notFound();

  const rows = (messagesRes.data ?? []) as {
    id: string;
    role: string;
    content: string;
    metadata: Record<string, unknown> | null;
  }[];

  return {
    course: { ...course, documents: course.documents ?? [] },
    concepts: (conceptsRes.data ?? []) as ChatPageData["concepts"],
    thread: thread ? { id: thread.id, title: thread.title } : null,
    messages: [...rows].reverse().map((m) => ({
      id: m.id,
      role: m.role as UIMessage["role"],
      parts: [{ type: "text" as const, text: m.content }],
      metadata: m.metadata ?? undefined,
    })),
  };
}
