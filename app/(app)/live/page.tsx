import Link from "next/link";
import { redirect } from "next/navigation";
import { Radio } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { courseLineVar } from "@/lib/course-color";
import type { LiveGameRow } from "@/lib/live/types";
import { ClaimGuestScores } from "@/components/live/ClaimGuestScores";
import styles from "@/components/live/live.module.css";

export const metadata = { title: "Live quiz" };

type GameListRow = Pick<LiveGameRow, "id" | "title" | "mode" | "status" | "course_id" | "created_at" | "opens_until"> & {
  live_players: { count: number }[];
};

interface PlayedRow {
  score: number;
  correct_count: number;
  joined_at: string;
  live_games: { id: string; title: string; status: string } | null;
}

function statusLabel(g: GameListRow): string {
  if (g.status === "draft") return "Draft";
  if (g.status === "finished") return "Finished";
  if (g.mode === "self") return "Open";
  return g.status === "lobby" ? "In lobby" : "Live now";
}

function primaryHref(g: GameListRow): string {
  if (g.status === "draft") return `/live/${g.id}/edit`;
  if (g.status === "finished") return `/live/${g.id}/results`;
  return `/live/${g.id}/host`;
}

/** Live quiz home: games you host, games you played, and a way in. */
export default async function LiveHome() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login?redirectTo=/live");

  const [{ data: games }, { data: played }] = await Promise.all([
    supabase
      .from("live_games")
      .select("id, title, mode, status, course_id, created_at, opens_until, live_players(count)")
      .eq("host_id", user.id)
      .order("created_at", { ascending: false })
      .limit(30)
      .returns<GameListRow[]>(),
    supabase
      .from("live_players")
      .select("score, correct_count, joined_at, live_games(id, title, status)")
      .eq("user_id", user.id)
      .order("joined_at", { ascending: false })
      .limit(10)
      .returns<PlayedRow[]>(),
  ]);

  const hosted = games ?? [];
  const mine = (played ?? []).filter((p) => p.live_games);

  return (
    <div className={styles.page}>
      <ClaimGuestScores />
      <header className={styles.head}>
        <h1 className={styles.title}>
          <Radio size={30} aria-hidden /> Live quiz
        </h1>
        <p className={styles.sub}>
          Run a quiz for a whole class. Players join on their phones with a PIN, no account needed. You get the marks as a
          spreadsheet at the end.
        </p>
        <div className={styles.headActions}>
          <Link href="/live/new" className={styles.primaryLink}>
            New live quiz
          </Link>
          <Link href="/play" className={styles.secondaryLink}>
            Join a game
          </Link>
        </div>
      </header>

      <section aria-labelledby="hosted">
        <h2 id="hosted" className={styles.h2}>
          Your games
        </h2>
        {hosted.length === 0 ? (
          <div className={styles.empty}>
            <p>No games yet. Pick a course and LoreBook drafts ten questions from its sources for you to check.</p>
          </div>
        ) : (
          <ul className={styles.list}>
            {hosted.map((g) => {
              const players = g.live_players?.[0]?.count ?? 0;
              return (
                <li
                  key={g.id}
                  className={styles.row}
                  style={{ "--line": g.course_id ? courseLineVar(g.course_id) : "var(--primary)" } as React.CSSProperties}
                >
                  <span className={styles.bar} aria-hidden />
                  <Link href={primaryHref(g)} className={styles.main}>
                    <strong>{g.title}</strong>
                    <span>
                      {g.mode === "self" ? "Self-paced" : "Live"} ·{" "}
                      {new Date(g.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })} ·{" "}
                      {players} {players === 1 ? "player" : "players"}
                    </span>
                  </Link>
                  <span className={styles.pill} data-status={g.status}>
                    {statusLabel(g)}
                  </span>
                  {g.status !== "draft" && (
                    <Link href={`/live/${g.id}/results`} className={styles.rowLink}>
                      Marks
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {mine.length > 0 && (
        <section aria-labelledby="played" className={styles.section}>
          <h2 id="played" className={styles.h2}>
            Games you played
          </h2>
          <ul className={styles.list}>
            {mine.map((p) => (
              <li key={p.live_games!.id} className={styles.row}>
                <span className={styles.bar} aria-hidden />
                <span className={styles.main}>
                  <strong>{p.live_games!.title}</strong>
                  <span>
                    {new Date(p.joined_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })} ·{" "}
                    {p.correct_count} correct
                  </span>
                </span>
                <span className={styles.score}>{p.score.toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
