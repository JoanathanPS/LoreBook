import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadLineMap } from "@/lib/study/line-map";
import { buildForecast } from "@/lib/study/forecast";
import { ForecastBoard } from "@/components/forecast/ForecastBoard";

export default async function ForecastPage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: course }, stations, { data: docs }] = await Promise.all([
    supabase.from("courses").select("id, name").eq("id", courseId).maybeSingle(),
    loadLineMap(supabase, courseId, user.id),
    supabase.from("documents").select("id, is_exam_paper").eq("course_id", courseId).eq("status", "ready"),
  ]);
  if (!course) notFound();

  const examPapers = (docs ?? []).filter((d) => d.is_exam_paper).length;
  const teaching = (docs ?? []).length - examPapers;
  const forecast = buildForecast(stations, teaching, examPapers);

  return (
    <ForecastBoard
      courseId={course.id}
      courseName={course.name}
      forecast={forecast}
      hasSources={(docs ?? []).length > 0}
    />
  );
}
