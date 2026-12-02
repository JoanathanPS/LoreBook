import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadLineMap } from "@/lib/study/line-map";
import { buildForecast } from "@/lib/study/forecast";
import { loadMemory } from "@/lib/study/memory";
import { loadExaminer } from "@/lib/study/examiner";
import { LineMap } from "@/components/map/LineMap";

export default async function LineMapPage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: course }, stations, { data: docs }, examiner] = await Promise.all([
    supabase
      .from("courses")
      .select("id, name, course_templates(code)")
      .eq("id", courseId)
      .maybeSingle<{ id: string; name: string; course_templates: { code: string } | null }>(),
    loadLineMap(supabase, courseId, user.id),
    supabase.from("documents").select("id, is_exam_paper").eq("course_id", courseId).eq("status", "ready"),
    loadExaminer(supabase, courseId),
  ]);
  if (!course) notFound();

  const ready = docs ?? [];
  const papers = ready.filter((d) => d.is_exam_paper).length;
  const forecast = stations.length ? buildForecast(stations, ready.length - papers, papers, examiner.profile) : undefined;
  const memory = stations.length ? await loadMemory(supabase, user.id, stations) : {};

  return (
    <LineMap
      courseId={course.id}
      courseName={course.name}
      stations={stations}
      readyDocs={ready.length}
      syllabus={course.course_templates?.code ?? null}
      forecast={forecast}
      memory={memory}
      examiner={examiner}
    />
  );
}
