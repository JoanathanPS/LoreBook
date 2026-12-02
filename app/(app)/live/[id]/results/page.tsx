import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { LiveResults, type ResultRow } from "@/components/live/LiveResults";
import { DuplicateGameButton } from "@/components/live/DuplicateGameButton";
import type { LiveAnswerRow, LiveGameRow, LivePlayerRow } from "@/lib/live/types";
import styles from "@/components/live/live.module.css";

export const metadata = { title: "Live quiz marks" };

/** Teacher results: marks per player, per-question % correct, CSV download. */
export default async function LiveResultsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect(`/login?redirectTo=/live/${id}/results`);

  const { data: game } = await supabase.from("live_games").select("*").eq("id", id).maybeSingle<LiveGameRow>();
  if (!game || game.host_id !== user.id) notFound();
  if (game.status === "draft") redirect(`/live/${id}/edit`);

  const [{ data: questions }, { data: players }, { data: answers }] = await Promise.all([
    supabase.from("live_questions").select("idx, prompt").eq("game_id", id).order("idx").returns<{ idx: number; prompt: string }[]>(),
    supabase.from("live_players").select("*").eq("game_id", id).eq("kicked", false).returns<LivePlayerRow[]>(),
    supabase.from("live_answers").select("player_id, idx, correct, points").eq("game_id", id).returns<Pick<LiveAnswerRow, "player_id" | "idx" | "correct" | "points">[]>(),
  ]);

  const qs = questions ?? [];
  // A live game ended early only counts the questions that were asked.
  const total =
    game.mode === "live" ? Math.max(0, Math.min(qs.length, game.status === "lobby" ? 0 : game.current_index + 1)) : qs.length;
  const asked = qs.slice(0, total);

  const byPlayer = new Map<string, Map<number, boolean>>();
  for (const a of answers ?? []) {
    const m = byPlayer.get(a.player_id) ?? new Map<number, boolean>();
    m.set(a.idx, a.correct);
    byPlayer.set(a.player_id, m);
  }

  const sorted = [...(players ?? [])].sort((a, b) => b.score - a.score || a.nickname.localeCompare(b.nickname));
  const rows: ResultRow[] = sorted.map((p) => {
    const m = byPlayer.get(p.id) ?? new Map<number, boolean>();
    const perQuestion = asked.map((q) => (m.has(q.idx) ? (m.get(q.idx) ? "correct" : "incorrect") : "no answer")) as ResultRow["perQuestion"];
    const marks = perQuestion.filter((x) => x === "correct").length;
    return { name: p.nickname, marks, score: p.score, rank: 1 + sorted.filter((o) => o.score > p.score).length, perQuestion };
  });

  const perQuestionPct = asked.map((q) => {
    const answeredRight = rows.filter((r) => r.perQuestion[q.idx] === "correct").length;
    return { idx: q.idx, prompt: q.prompt, pct: rows.length ? Math.round((answeredRight / rows.length) * 100) : 0 };
  });

  return (
    <div className={styles.page}>
      <Link href="/live" className={styles.back}>
        ← Live quiz
      </Link>
      <header className={styles.head}>
        <h1 className={styles.title}>{game.title}</h1>
        <p className={styles.sub}>
          {game.mode === "self" ? "Self-paced" : "Live"} ·{" "}
          {new Date(game.started_at ?? game.created_at).toLocaleDateString(undefined, {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}{" "}
          · {rows.length} {rows.length === 1 ? "player" : "players"} · {total} {total === 1 ? "question" : "questions"}
          {game.status !== "finished" && " · still running"}
        </p>
        <div className={styles.headActions}>
          {game.status !== "finished" && (
            <Link href={`/live/${id}/host`} className={styles.secondaryLink}>
              Back to the game
            </Link>
          )}
          <DuplicateGameButton gameId={id} />
        </div>
      </header>
      <LiveResults title={game.title} total={total} rows={rows} perQuestion={perQuestionPct} />
    </div>
  );
}
