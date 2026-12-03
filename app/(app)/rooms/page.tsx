import Link from "next/link";
import { redirect } from "next/navigation";
import { Users, Volume2 } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { liveKitEnv } from "@/lib/voice/start";
import { roomCounts } from "@/lib/rooms/server";
import styles from "@/components/rooms/rooms.module.css";

export const metadata = { title: "Study rooms" };

export default async function RoomsPage() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login?redirectTo=/rooms");

  // RLS returns the courses the user owns or joined; channels in those courses.
  const [{ data: courseRows }, { data: channelRows }] = await Promise.all([
    supabase.from("courses").select("id, name, user_id").order("created_at", { ascending: false }),
    supabase.from("room_channels").select("id, course_id, name"),
  ]);
  const courses = (courseRows ?? []) as { id: string; name: string; user_id: string }[];
  const channels = (channelRows ?? []) as { id: string; course_id: string; name: string }[];

  const env = liveKitEnv();
  const counts = env ? await roomCounts(env, channels.map((c) => c.id)) : {};
  const live = (courseId: string) =>
    channels
      .filter((c) => c.course_id === courseId && (counts[c.id] ?? 0) > 0)
      .map((c) => ({ name: c.name, n: counts[c.id] ?? 0 }));

  return (
    <div className={styles.listPage}>
      <header className={styles.listHead}>
        <h1 className={styles.title}>Study rooms</h1>
        <p className={styles.muted}>
          Voice channels for each course. Drop in to study with classmates, present your screen to explain something,
          or sit in a silent focus room.
        </p>
      </header>

      {courses.length === 0 ? (
        <p className={styles.muted}>
          Make a course first in the <Link href="/library">Library</Link>, then invite classmates to it.
        </p>
      ) : (
        <ul className={styles.courseList}>
          {courses.map((c) => {
            const now = live(c.id);
            const total = now.reduce((a, b) => a + b.n, 0);
            return (
              <li key={c.id}>
                <Link href={`/rooms/${c.id}`} className={styles.courseCard}>
                  <span className={styles.courseCardName}>{c.name}</span>
                  <span className={styles.fine}>{c.user_id === user.id ? "Your course" : "Joined"}</span>
                  {total > 0 ? (
                    <span className={styles.liveLine}>
                      <span className={styles.liveDot} aria-hidden />
                      {now.map((r) => `${r.n} in ${r.name}`).join(" · ")}
                    </span>
                  ) : (
                    <span className={styles.fine}>
                      <Volume2 size={13} /> Nobody here right now
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <p className={styles.fine}>
        <Users size={13} /> Only people in a course can join its room. Course owners invite classmates with the Invite
        button.
      </p>
    </div>
  );
}
