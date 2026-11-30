import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadLineMap } from "@/lib/study/line-map";
import { buildForecast } from "@/lib/study/forecast";
import { Timetable, type TimetableCourseData } from "@/components/plan/Timetable";

/** Timetable: one plan across every course with an exam coming up. */
export default async function PlanPage() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: courses }, { data: cards }, { data: docs }] = await Promise.all([
    supabase.from("courses").select("id, name, user_id, exam_date").order("created_at", { ascending: true }),
    supabase
      .from("flashcards")
      .select("deck_id, due_at, study_artifacts!inner(course_id, title)")
      .eq("user_id", user.id)
      .lte("due_at", new Date(Date.now() + 45 * 86_400_000).toISOString())
      .limit(3000),
    supabase.from("documents").select("course_id, is_exam_paper").eq("status", "ready"),
  ]);

  const list = courses ?? [];
  const data: TimetableCourseData[] = await Promise.all(
    list.map(async (c) => {
      const stations = await loadLineMap(supabase, c.id, user.id);
      const courseDocs = (docs ?? []).filter((d) => d.course_id === c.id);
      const papers = courseDocs.filter((d) => d.is_exam_paper).length;
      const forecast = buildForecast(stations, courseDocs.length - papers, papers);
      return {
        id: c.id,
        name: c.name,
        isOwner: c.user_id === user.id,
        examDate: (c.exam_date as string | null) ?? null,
        hasMap: stations.length > 0,
        concepts: forecast.rows.map((r) => ({
          conceptId: r.station.id,
          name: r.station.name,
          priority: r.urgency,
          mastery: r.readiness ?? 0.35,
        })),
        dueCards: (cards ?? [])
          .filter((card) => {
            const a = Array.isArray(card.study_artifacts) ? card.study_artifacts[0] : card.study_artifacts;
            return a?.course_id === c.id;
          })
          .map((card) => {
            const a = Array.isArray(card.study_artifacts) ? card.study_artifacts[0] : card.study_artifacts;
            return { deckId: card.deck_id as string, deckTitle: (a?.title as string) ?? "Flashcards", dueAt: card.due_at as string };
          }),
      };
    }),
  );

  return <Timetable courses={data} />;
}
