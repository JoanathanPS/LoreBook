"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";

export async function createCourse(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // A picked syllabus template; RLS only returns approved ones or the user's own drafts.
  const templateId = String(formData.get("template_id") ?? "");
  let template_id: string | null = null;
  if (templateId) {
    const { data: t } = await supabase.from("course_templates").select("id").eq("id", templateId).maybeSingle();
    template_id = t?.id ?? null;
  }

  const { data } = await supabase
    .from("courses")
    .insert({ user_id: user.id, name: name.slice(0, 160), ...(template_id ? { template_id } : {}) })
    .select("id")
    .single();
  revalidatePath("/library");
  // Straight to the new course's hub, where its first upload goes.
  if (data?.id) redirect(`/course/${data.id}`);
}

export async function deleteCourse(formData: FormData) {
  const courseId = String(formData.get("courseId") ?? "");
  if (!courseId) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // RLS (courses_owner_all) already restricts this to the owner; documents,
  // study_artifacts, etc. all reference courses with `on delete cascade`.
  await supabase.from("courses").delete().eq("id", courseId);
  revalidatePath("/library");
  // The course's own pages no longer exist; land back on the Depot.
  redirect("/library");
}

/** Renames a course. Only the owner can (RLS courses_owner_all). */
export async function renameCourse(courseId: string, rawName: string): Promise<{ error?: string }> {
  const name = rawName.trim().replace(/\s+/g, " ");
  if (!name) return { error: "Give the course a name." };
  if (name.length > 80) return { error: "Keep it under 80 characters." };

  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return { error: "Sign in again." };

  const { data, error } = await supabase.from("courses").update({ name }).eq("id", courseId).select("id");
  if (error) {
    // 23505: a unique (user_id, name) constraint, if the database has one.
    return { error: error.code === "23505" ? "You already have a course with that name." : "Couldn't rename it. Try again." };
  }
  if (!data?.length) return { error: "Only the course owner can rename it." };

  // The name shows in the sidebar, the Depot and every course page.
  revalidatePath("/", "layout");
  return {};
}
