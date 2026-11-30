"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { isISODate } from "@/lib/study/exam-plan";

/** Sets (or clears, with an empty date) a course's exam date. Owner only. */
export async function setExamDate(courseId: string, examDate: string): Promise<{ error: string | null }> {
  const date = examDate.trim();
  if (date && !isISODate(date)) return { error: "Pick a valid date." };

  const supabase = await createClient();
  if (!(await requireUserId(supabase))) return { error: "Sign in again." };

  const { data, error } = await supabase
    .from("courses")
    .update({ exam_date: date || null })
    .eq("id", courseId)
    .select("id");
  if (error) return { error: "Couldn't save the date. Try again." };
  if (!data?.length) return { error: "Only the course owner can set its exam date." };

  revalidatePath("/plan");
  return { error: null };
}
