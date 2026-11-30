"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isISODate } from "@/lib/study/exam-plan";

export type ExamDateState = { error: string | null; saved: boolean };

/** Sets (or clears, when the date is empty) a course's exam date. */
export async function setExamDate(
  _prev: ExamDateState,
  formData: FormData,
): Promise<ExamDateState> {
  const courseId = String(formData.get("courseId") ?? "");
  const examDate = String(formData.get("examDate") ?? "").trim();

  if (!courseId) return { error: "Missing course.", saved: false };
  if (examDate && !isISODate(examDate)) {
    return { error: "Pick a valid date.", saved: false };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Your session expired. Sign in again.", saved: false };

  const { data, error } = await supabase
    .from("courses")
    .update({ exam_date: examDate || null })
    .eq("id", courseId)
    .select("id");

  if (error) {
    console.error("[plan] failed to save exam date:", error.message);
    return {
      error: /exam_date/.test(error.message)
        ? "Exam dates need migration 0022 applied to the database."
        : "Couldn't save the exam date. Try again.",
      saved: false,
    };
  }
  if (!data || data.length === 0) {
    return { error: "Only the course owner can set its exam date.", saved: false };
  }

  revalidatePath(`/plan/${courseId}`);
  return { error: null, saved: true };
}
