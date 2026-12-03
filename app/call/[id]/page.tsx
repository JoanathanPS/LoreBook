import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUser } from "@/lib/supabase/session-user";
import { liveKitEnv } from "@/lib/voice/start";
import { loadChannels, membersInChannels, resolveCallInvite, roomCourse } from "@/lib/rooms/server";
import { CallInvite } from "@/components/rooms/CallInvite";
import styles from "@/components/rooms/rooms.module.css";

export const metadata = { title: "Join the call", robots: { index: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A study-room call link. Anyone with it can hop into the call first;
 * joining the course (notes, quizzes) is offered from inside the call.
 */
export default async function CallPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ch?: string }>;
}) {
  const { id } = await params;
  const { ch } = await searchParams;
  if (!UUID.test(id)) notFound();

  const admin = createAdminClient();
  const invite = await resolveCallInvite(admin, id);
  if (!invite) notFound();

  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  // Guests sign in first: one account per person keeps calls (and LiveKit minutes) accountable.
  if (!user) {
    const back = `/call/${id}${ch && UUID.test(ch) ? `?ch=${ch}` : ""}`;
    redirect(`/login?redirectTo=${encodeURIComponent(back)}`);
  }

  // Already in the course: open the full room instead.
  if (await roomCourse(supabase, invite.courseId, user.id)) {
    redirect(`/rooms/${invite.courseId}${ch && UUID.test(ch) ? `?ch=${ch}` : ""}`);
  }

  if (invite.expired) {
    return (
      <div className={styles.callPage}>
        <div className={styles.callCard}>
          <h1 className={styles.title}>This call link has expired</h1>
          <p className={styles.muted}>Ask whoever shared {invite.courseName} for a new link.</p>
          <Link href="/" className={styles.ghost}>
            Go to LoreBook
          </Link>
        </div>
      </div>
    );
  }

  const channels = await loadChannels(admin, invite.courseId, invite.ownerId);
  const env = liveKitEnv();
  // Only channels with someone from the course in them can be joined.
  const counts = env ? await membersInChannels(env, channels.map((c) => c.id)) : {};
  const live = channels.filter((c) => (counts[c.id] ?? 0) > 0);
  const picked = live.find((c) => c.id === ch) ?? live[0];

  return (
    <CallInvite
      inviteId={invite.id}
      courseName={invite.courseName}
      channels={live}
      counts={counts}
      initialChannelId={picked?.id ?? null}
      signedInName={user.name ?? "you"}
    />
  );
}
