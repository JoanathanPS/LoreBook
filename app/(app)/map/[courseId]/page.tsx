import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadLineMap } from "@/lib/study/line-map";
import { LineMap } from "@/components/map/LineMap";

export default async function LineMapPage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: course }, stations, { count: readyDocs }] = await Promise.all([
    supabase.from("courses").select("id, name").eq("id", courseId).maybeSingle(),
    loadLineMap(supabase, courseId, user.id),
    supabase
      .from("documents")
      .select("id", { count: "exact", head: true })
      .eq("course_id", courseId)
      .eq("status", "ready"),
  ]);
  if (!course) notFound();

  return <LineMap courseId={course.id} courseName={course.name} stations={stations} readyDocs={readyDocs ?? 0} />;
}
