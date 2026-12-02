"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminEmail } from "@/lib/admin";
import { searchTemplates, type TemplateHit } from "@/lib/syllabus/templates";

/** Template search for the course picker. Approved templates plus the caller's drafts. */
export async function searchSyllabus(query: string): Promise<TemplateHit[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  return searchTemplates(supabase, query);
}

/** Links (or unlinks, with null) a syllabus template to a course. Owner only, via RLS. */
export async function linkCourseTemplate(courseId: string, templateId: string | null): Promise<{ error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in" };

  const { data, error } = await supabase
    .from("courses")
    .update({ template_id: templateId })
    .eq("id", courseId)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Only the course owner can change its syllabus." };

  revalidatePath(`/course/${courseId}`);
  revalidatePath(`/map/${courseId}`);
  return {};
}

async function requireAdmin(): Promise<{ error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isAdminEmail(user.email)) return { error: "Admins only." };
  return {};
}

/** Approve or reject one template. Approval fails if the same code already has an approved one. */
export async function reviewTemplate(id: string, status: "approved" | "rejected"): Promise<{ error?: string }> {
  const gate = await requireAdmin();
  if (gate.error) return gate;
  const { error } = await createAdminClient()
    .from("course_templates")
    .update({ status, reviewed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) {
    return {
      error: error.code === "23505" ? "This code already has an approved template. Reject one of them." : error.message,
    };
  }
  revalidatePath("/admin/templates");
  return {};
}

/** Approves every official draft at once (the bulk import from university PDFs). */
export async function approveOfficialDrafts(university: string, regulation: string): Promise<{ error?: string; count?: number }> {
  const gate = await requireAdmin();
  if (gate.error) return gate;
  const admin = createAdminClient();
  const { data: drafts, error } = await admin
    .from("course_templates")
    .select("id, code")
    .eq("status", "draft")
    .eq("origin", "official")
    .eq("university", university)
    .eq("regulation", regulation);
  if (error) return { error: error.message };

  const { data: approved } = await admin
    .from("course_templates")
    .select("code")
    .eq("status", "approved")
    .eq("university", university)
    .eq("regulation", regulation);
  const taken = new Set((approved ?? []).map((r) => String(r.code).toUpperCase()));
  const ids = (drafts ?? []).filter((d) => !taken.has(String(d.code).toUpperCase())).map((d) => d.id as string);

  for (let i = 0; i < ids.length; i += 200) {
    const { error: upErr } = await admin
      .from("course_templates")
      .update({ status: "approved", reviewed_at: new Date().toISOString() })
      .in("id", ids.slice(i, i + 200));
    if (upErr) return { error: upErr.message };
  }
  revalidatePath("/admin/templates");
  return { count: ids.length };
}
