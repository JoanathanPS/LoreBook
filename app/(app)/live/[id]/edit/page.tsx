import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { LiveEditor } from "@/components/live/LiveEditor";
import type { LiveGameRow, LiveQuestionDraft } from "@/lib/live/types";

export const metadata = { title: "Edit live quiz" };

export default async function EditLivePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect(`/login?redirectTo=/live/${id}/edit`);

  const { data: game } = await supabase.from("live_games").select("*").eq("id", id).maybeSingle<LiveGameRow>();
  if (!game || game.host_id !== user.id) notFound();
  if (game.status !== "draft") redirect(game.status === "finished" ? `/live/${id}/results` : `/live/${id}/host`);

  const { data: rows } = await supabase
    .from("live_questions")
    .select("prompt, choices, correct, explanation, citation, time_limit")
    .eq("game_id", id)
    .order("idx", { ascending: true })
    .returns<LiveQuestionDraft[]>();

  return (
    <LiveEditor
      gameId={id}
      initialTitle={game.title}
      initialQuestions={rows ?? []}
      initialSettings={{
        join_policy: game.join_policy ?? "anyone",
        roster: game.roster ?? [],
        shuffle: game.shuffle ?? false,
        auto_advance: game.auto_advance ?? null,
      }}
    />
  );
}
