import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadChat } from "@/lib/chat/load-chat";
import { ChatPanel } from "@/components/chat/ChatPanel";

/** A fresh chat on this course; the thread is created with the first message. */
export default async function NewChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ q?: string; tutor?: string }>;
}) {
  const { courseId } = await params;
  const { q, tutor } = await searchParams;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const data = await loadChat(supabase, courseId, null);
  return (
    <ChatPanel
      key="new"
      courseId={data.course.id}
      courseName={data.course.name}
      documents={data.course.documents}
      concepts={data.concepts}
      made={data.made}
      pickUp={data.pickUp}
      threadId={null}
      threadTitle={null}
      initialMessages={[]}
      initialInput={typeof q === "string" ? q.slice(0, 500) : ""}
      initialTutor={tutor === "1"}
    />
  );
}
