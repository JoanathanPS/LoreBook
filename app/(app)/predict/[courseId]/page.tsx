import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { ExamPredictorView } from "@/components/predict/ExamPredictorView";
import { loadCoursePriorities } from "@/lib/study/priorities";

export default async function PredictPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: course }, { priorities, examPaperCount }] = await Promise.all([
    supabase.from("courses").select("id, name").eq("id", courseId).single(),
    loadCoursePriorities(supabase, courseId),
  ]);
  if (!course) notFound();

  return (
    <>
      <ExamPredictorView
        courseId={course.id}
        courseName={course.name}
        examPaperCount={examPaperCount}
        priorities={priorities}
      />
    </>
  );
}
