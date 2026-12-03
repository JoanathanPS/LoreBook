import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUser } from "@/lib/supabase/session-user";
import { liveKitEnv } from "@/lib/voice/start";
import { loadChannels, roomCourse, roomPresence } from "@/lib/rooms/server";
import { StudyRoom } from "@/components/rooms/StudyRoom";

export const metadata = { title: "Study room" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function StudyRoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ ch?: string }>;
}) {
  const { courseId } = await params;
  const { ch } = await searchParams;
  if (!UUID.test(courseId)) notFound();
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect(`/login?redirectTo=/rooms/${courseId}`);

  const course = await roomCourse(supabase, courseId, user.id);
  if (!course) notFound();

  const channels = await loadChannels(createAdminClient(), courseId, user.id);
  const env = liveKitEnv();
  const presence = env ? await roomPresence(env, channels) : {};

  return (
    <StudyRoom
      courseId={course.id}
      courseName={course.name}
      isOwner={course.isOwner}
      initialChannels={channels}
      initialPresence={presence}
      autoJoinChannelId={ch && channels.some((c) => c.id === ch) ? ch : null}
    />
  );
}
