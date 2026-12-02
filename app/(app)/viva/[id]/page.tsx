import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { VivaReportView, type ReportTurn } from "@/components/voice/VivaReportView";
import type { TurnEvaluation, VivaPlan, VivaReport, VivaStyle } from "@/lib/viva/types";

export const metadata = { title: "Viva report" };

export default async function VivaReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect(`/login?redirectTo=/viva/${id}`);

  const { data: viva } = await supabase
    .from("viva_sessions")
    .select("id, course_id, style, minutes, focus, status, plan, report, consent_training, created_at, courses(name)")
    .eq("id", id)
    .maybeSingle();
  if (!viva) notFound();

  const { data: turnRows } = await supabase
    .from("viva_turns")
    .select("id, plan_id, kind, question, answer, evaluation, score, max_score, user_score, user_feedback")
    .eq("viva_id", id)
    .order("seq");

  const plan = (viva.plan ?? { items: [], sources: [] }) as VivaPlan;
  const turns: ReportTurn[] = (turnRows ?? []).map((t) => ({
    id: t.id as string,
    topic: plan.items.find((p) => p.id === t.plan_id)?.topic ?? "",
    kind: t.kind as ReportTurn["kind"],
    question: t.question as string,
    answer: t.answer as string,
    evaluation: t.evaluation as TurnEvaluation | null,
    score: Number(t.score ?? 0),
    max: Number(t.max_score ?? 0),
    userScore: t.user_score === null ? null : Number(t.user_score),
    userFeedback: (t.user_feedback as string | null) ?? null,
  }));
  const courseName = (viva.courses as unknown as { name: string } | null)?.name ?? "Course";

  return (
    <VivaReportView
      id={viva.id as string}
      courseId={viva.course_id as string}
      courseName={courseName}
      style={viva.style as VivaStyle}
      minutes={viva.minutes as number}
      focus={(viva.focus as string | null) ?? null}
      status={viva.status as string}
      createdAt={viva.created_at as string}
      report={(viva.report as VivaReport | null) ?? null}
      sources={plan.sources}
      consent={viva.consent_training as boolean}
      turns={turns}
    />
  );
}
