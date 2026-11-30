import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadChat } from "@/lib/chat/load-chat";
import { ChatPanel } from "@/components/chat/ChatPanel";

export default async function ThreadPage({
  params,
}: {
  params: Promise<{ courseId: string; threadId: string }>;
}) {
  const { courseId, threadId } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const data = await loadChat(supabase, courseId, threadId);
  return (
    <ChatPanel
      key={threadId}
      courseId={data.course.id}
      courseName={data.course.name}
      documents={data.course.documents}
      concepts={data.concepts}
      made={data.made}
      pickUp={data.pickUp}
      threadId={threadId}
      threadTitle={data.thread?.title ?? null}
      initialMessages={data.messages}
    />
  );
}
