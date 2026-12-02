import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { HostStage, type HostQuestion } from "@/components/live/HostStage";
import type { LiveAnswerRow, LiveGameRow, LivePlayerRow } from "@/lib/live/types";

export const metadata = { title: "Host live quiz" };

export default async function HostLivePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect(`/login?redirectTo=/live/${id}/host`);

  const { data: game } = await supabase.from("live_games").select("*").eq("id", id).maybeSingle<LiveGameRow>();
  if (!game || game.host_id !== user.id) notFound();
  if (game.status === "draft") redirect(`/live/${id}/edit`);

  const [{ data: questions }, { data: players }, { data: answers }] = await Promise.all([
    supabase
      .from("live_questions")
      .select("idx, prompt, choices, correct, explanation, citation, time_limit")
      .eq("game_id", id)
      .order("idx")
      .returns<HostQuestion[]>(),
    supabase.from("live_players").select("*").eq("game_id", id).order("joined_at").returns<LivePlayerRow[]>(),
    supabase
      .from("live_answers")
      .select("*")
      .eq("game_id", id)
      .eq("idx", Math.max(0, game.current_index))
      .returns<LiveAnswerRow[]>(),
  ]);

  return (
    <HostStage
      initialGame={game}
      questions={questions ?? []}
      initialPlayers={players ?? []}
      initialAnswers={answers ?? []}
      renderedAt={new Date().toISOString()}
    />
  );
}
