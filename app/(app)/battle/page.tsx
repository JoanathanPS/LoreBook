import Link from "next/link";
import { redirect } from "next/navigation";
import { Swords } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { courseLineVar } from "@/lib/course-color";
import { StartBattleButton } from "@/components/battle/StartBattleButton";
import styles from "./page.module.css";

interface QuizRow {
  id: string;
  title: string;
  course_id: string;
  created_at: string;
  courses: { name: string } | { name: string }[] | null;
}

interface BattleRow {
  id: string;
  host_id: string;
  guest_id: string | null;
  status: "waiting" | "active" | "finished";
  scores: Record<string, number> | null;
  created_at: string;
  quiz_id: string;
}

const STATUS = { waiting: "Waiting for opponent", active: "In progress", finished: "Finished" } as const;

/** Quiz battles: challenge a friend on one of your quizzes, head to head. */
export default async function BattleHome() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: quizzes }, { data: battles }] = await Promise.all([
    supabase
      .from("study_artifacts")
      .select("id, title, course_id, created_at, courses(name)")
      .eq("kind", "quiz")
      .eq("status", "ready")
      .order("created_at", { ascending: false })
      .limit(40)
      .returns<QuizRow[]>(),
    supabase
      .from("battle_sessions")
      .select("id, host_id, guest_id, status, scores, created_at, quiz_id")
      .or(`host_id.eq.${user.id},guest_id.eq.${user.id}`)
      .order("created_at", { ascending: false })
      .limit(12)
      .returns<BattleRow[]>(),
  ]);

  const quizTitle = new Map((quizzes ?? []).map((q) => [q.id, q.title]));

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>
          <Swords size={30} aria-hidden /> Quiz battle
        </h1>
        <p className={styles.sub}>
          Pick a quiz, send the link to a friend, and answer the same questions head to head. Highest score wins.
        </p>
      </header>

      <section aria-labelledby="pick">
        <h2 id="pick" className={styles.h2}>
          Start a battle
        </h2>
        {(quizzes ?? []).length === 0 ? (
          <div className={styles.empty}>
            <p>You need a quiz first. Open a course, go to Practice, and make one from its sources.</p>
            <Link href="/library" className={styles.link}>
              Go to the Depot
            </Link>
          </div>
        ) : (
          <ul className={styles.list}>
            {(quizzes ?? []).map((q) => {
              const course = Array.isArray(q.courses) ? q.courses[0] : q.courses;
              return (
                <li key={q.id} className={styles.row} style={{ "--line": courseLineVar(q.course_id) } as React.CSSProperties}>
                  <span className={styles.bar} aria-hidden />
                  <span className={styles.main}>
                    <strong>{q.title}</strong>
                    <span>{course?.name ?? "Course"}</span>
                  </span>
                  <StartBattleButton quizId={q.id} courseId={q.course_id} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {(battles ?? []).length > 0 && (
        <section aria-labelledby="recent" className={styles.section}>
          <h2 id="recent" className={styles.h2}>
            Your battles
          </h2>
          <ul className={styles.list}>
            {(battles ?? []).map((b) => {
              const mine = b.scores?.[user.id];
              const opponent = b.host_id === user.id ? b.guest_id : b.host_id;
              const theirs = opponent ? b.scores?.[opponent] : undefined;
              const result =
                b.status === "finished" && mine != null && theirs != null
                  ? mine > theirs
                    ? `Won ${mine}–${theirs}`
                    : mine < theirs
                      ? `Lost ${mine}–${theirs}`
                      : `Draw ${mine}–${theirs}`
                  : STATUS[b.status];
              return (
                <li key={b.id}>
                  <Link href={`/battle/${b.id}`} className={styles.battle}>
                    <span className={styles.main}>
                      <strong>{quizTitle.get(b.quiz_id) ?? "Quiz battle"}</strong>
                      <span>{new Date(b.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
                    </span>
                    <span className={styles.result} data-status={b.status}>
                      {result}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
