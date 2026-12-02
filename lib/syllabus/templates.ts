import type { SupabaseClient } from "@supabase/supabase-js";
import { TEMPLATE_COLUMNS, type CourseTemplate } from "./types";

export interface TemplateHit {
  id: string;
  university: string;
  regulation: string;
  code: string;
  title: string;
  department: string | null;
  status: CourseTemplate["status"];
}

const HIT_COLUMNS = "id, university, regulation, code, title, department, status";

/**
 * Finds templates by course code ("CS3491", "cs 3491") or title words
 * ("machine learning"). RLS returns approved templates plus the caller's own
 * drafts. Codes match first, then titles.
 */
export async function searchTemplates(supabase: SupabaseClient, raw: string, limit = 8): Promise<TemplateHit[]> {
  const q = raw.trim().replace(/[%_,()]/g, " ").replace(/\s+/g, " ");
  if (q.length < 2) return [];
  const code = q.replace(/\s+/g, "").toUpperCase();
  const looksLikeCode = /\d/.test(code) && code.length <= 10;

  const [byCode, byTitle] = await Promise.all([
    looksLikeCode
      ? supabase.from("course_templates").select(HIT_COLUMNS).ilike("code", `${code}%`).neq("status", "rejected").limit(limit)
      : Promise.resolve({ data: [] as TemplateHit[] }),
    supabase
      .from("course_templates")
      .select(HIT_COLUMNS)
      .ilike("title", `%${q.split(" ").join("%")}%`)
      .neq("status", "rejected")
      .limit(limit),
  ]);
  const seen = new Set<string>();
  const out: TemplateHit[] = [];
  for (const row of [...((byCode.data ?? []) as TemplateHit[]), ...((byTitle.data ?? []) as TemplateHit[])]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out.slice(0, limit);
}

export async function getTemplate(supabase: SupabaseClient, id: string): Promise<CourseTemplate | null> {
  const { data } = await supabase.from("course_templates").select(TEMPLATE_COLUMNS).eq("id", id).maybeSingle<CourseTemplate>();
  return data ?? null;
}

/** The template linked to a course, if any (readable when approved or the caller's own draft). */
export async function getCourseTemplate(supabase: SupabaseClient, courseId: string): Promise<CourseTemplate | null> {
  const { data } = await supabase.from("courses").select("template_id").eq("id", courseId).maybeSingle<{ template_id: string | null }>();
  return data?.template_id ? getTemplate(supabase, data.template_id) : null;
}

/** Plain-text syllabus for prompts: units, hours and topics. */
export function syllabusOutline(t: CourseTemplate, maxChars = 3000): string {
  const lines = [`${t.code} ${t.title} (${t.university} ${t.regulation})`];
  for (const u of t.units) {
    lines.push(`Unit ${u.no}: ${u.title}${u.hours ? ` (${u.hours} h)` : ""}: ${u.topics.join("; ")}`);
  }
  return lines.join("\n").slice(0, maxChars);
}
