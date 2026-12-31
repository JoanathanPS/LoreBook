"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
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

const COURSES_PER_UPLOAD = 12;

/**
 * Adds the courses a student or teacher picked from their syllabus. A course
 * they already have under that code gets the syllabus instead of a twin.
 */
export async function addCoursesFromSyllabus(templateIds: string[]): Promise<{ error?: string; courses?: { id: string; name: string }[] }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in again." };
  const ids = [...new Set(templateIds)].slice(0, COURSES_PER_UPLOAD);
  if (!ids.length) return { error: "Pick at least one course." };

  const [{ data: templates }, { data: mine }] = await Promise.all([
    supabase.from("course_templates").select("id, code, title, units").in("id", ids),
    supabase.from("courses").select("id, name, template_id").eq("user_id", user.id),
  ]);
  const owned = mine ?? [];
  const done: { id: string; name: string }[] = [];
  const fresh: { user_id: string; name: string; template_id: string }[] = [];
  for (const t of templates ?? []) {
    const code = String(t.code).toUpperCase();
    // "CSA07", "CSA0710 Networks" and "csa 07" are all this course.
    const twin = owned.find((c) => {
      const name = String(c.name).replace(/\s+/g, "").toUpperCase();
      return c.template_id === t.id || (name.startsWith(code) && !/^\d(?!\d)/.test(name.slice(code.length)));
    });
    if (!twin) {
      fresh.push({ user_id: user.id, name: `${t.code} ${t.title}`.slice(0, 160), template_id: t.id as string });
      continue;
    }
    done.push({ id: twin.id as string, name: twin.name as string });
    // A listed course without topics never replaces a syllabus they already have.
    if (twin.template_id !== t.id && (!twin.template_id || (t.units as unknown[]).length)) {
      const { error } = await supabase.from("courses").update({ template_id: t.id }).eq("id", twin.id).eq("user_id", user.id);
      if (error) return { error: "Couldn't add those courses. Try again." };
    }
  }
  if (fresh.length) {
    const { data: made, error } = await supabase.from("courses").insert(fresh).select("id, name");
    if (error) return { error: "Couldn't add those courses. Try again." };
    done.push(...(made as { id: string; name: string }[]));
  }
  await finishSyllabusPrompt();
  revalidatePath("/", "layout");
  return { courses: done };
}

/** The "upload your syllabus" card is asked once; this stops it coming back. */
export async function finishSyllabusPrompt(): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ data: { syllabus_asked: true } });
  if (error) return { error: "Couldn't save that. Try again." };
  // Pages read this from the session token, so get a fresh one.
  await supabase.auth.refreshSession();
  revalidatePath("/library");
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

/**
 * Approve or reject one template. A course that is listed without topics
 * (the SIMATS R2025 list) is filled in from the approved upload, so everyone
 * already on that code gets it. Otherwise approval fails if the same code
 * already has an approved syllabus.
 */
export async function reviewTemplate(id: string, status: "approved" | "rejected"): Promise<{ error?: string }> {
  const gate = await requireAdmin();
  if (gate.error) return gate;
  const admin = createAdminClient();
  if (status === "approved") {
    const filled = await fillListedCourse(admin, id);
    if (filled.error) return filled;
    if (filled.done) {
      revalidatePath("/admin/templates");
      return {};
    }
  }
  const { error } = await admin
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

/** Copies an upload into the listed-but-empty course with the same code, and moves the uploader's courses onto it. */
async function fillListedCourse(admin: SupabaseClient, id: string): Promise<{ error?: string; done?: boolean }> {
  const { data: draft } = await admin
    .from("course_templates")
    .select("university, regulation, code, units, textbooks, exam_pattern")
    .eq("id", id)
    .maybeSingle();
  if (!draft) return { error: "That upload is gone." };
  const { data: listed } = await admin
    .from("course_templates")
    .select("id, units")
    .match({ university: draft.university, regulation: draft.regulation, code: draft.code, status: "approved" })
    .neq("id", id)
    .maybeSingle<{ id: string; units: unknown[] }>();
  // Nothing to merge with, or both have topics: the unique index decides.
  if (!listed || (listed.units.length && draft.units.length)) return {};

  const now = new Date().toISOString();
  if (draft.units.length) {
    const { error } = await admin
      .from("course_templates")
      .update({ units: draft.units, textbooks: draft.textbooks, exam_pattern: draft.exam_pattern, reviewed_at: now, updated_at: now })
      .eq("id", listed.id);
    if (error) return { error: error.message };
  }
  const { error: moveError } = await admin.from("courses").update({ template_id: listed.id }).eq("template_id", id);
  if (moveError) return { error: moveError.message };
  // The draft's content now lives in the listed course.
  const { error: closeError } = await admin.from("course_templates").update({ status: "rejected", reviewed_at: now }).eq("id", id);
  return closeError ? { error: closeError.message } : { done: true };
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

/** Approves one student's course list (their drafts without topics) in one go. */
export async function approveCourseList(
  university: string,
  regulation: string,
  createdBy: string,
): Promise<{ error?: string; count?: number }> {
  const gate = await requireAdmin();
  if (gate.error) return gate;
  const admin = createAdminClient();
  const { data: drafts, error } = await admin
    .from("course_templates")
    .select("id, code, units")
    .match({ university, regulation, created_by: createdBy, status: "draft", origin: "student" })
    .returns<{ id: string; code: string; units: unknown[] }[]>();
  if (error) return { error: error.message };
  const empty = drafts.filter((d) => !d.units.length);
  const { data: approved } = await admin
    .from("course_templates")
    .select("code")
    .match({ university, regulation, status: "approved" })
    .in("code", empty.map((d) => d.code));
  const taken = new Set((approved ?? []).map((r) => String(r.code)));

  // Listed meanwhile by someone else: move this student's courses onto that one.
  for (const d of empty.filter((x) => taken.has(x.code))) {
    const merged = await fillListedCourse(admin, d.id);
    if (merged.error) return { error: merged.error };
  }
  const ids = empty.filter((d) => !taken.has(d.code)).map((d) => d.id);
  if (ids.length) {
    const { error: upErr } = await admin
      .from("course_templates")
      .update({ status: "approved", reviewed_at: new Date().toISOString() })
      .in("id", ids);
    if (upErr) return { error: upErr.message };
  }
  revalidatePath("/admin/templates");
  return { count: ids.length };
}
