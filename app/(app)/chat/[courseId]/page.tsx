import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadChat } from "@/lib/chat/load-chat";
import { ChatPanel } from "@/components/chat/ChatPanel";

/** A fresh chat on this course; the thread is created with the first message. */
export default async function NewChatPage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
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
      threadId={null}
      threadTitle={null}
      initialMessages={[]}
    />
  );
}
