import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A lore group is one course code at one college. The caller belongs to the
 * group for every syllabus-linked course they own or joined, at the college
 * on their profile. Everything in lib/lore checks membership through here
 * before touching the (server-only) lore tables.
 */
export interface LoreGroup {
  code: string;
  title: string;
  templateId: string;
  /** The student's own course(s) on this code, for "Add to my course". */
  courseIds: string[];
  college: string;
  collegeKey: string;
}

export interface LoreContext {
  college: string | null;
  /** Profile visibility 'private' opts the student out of pulse counts and auto-sharing. */
  private: boolean;
  groups: LoreGroup[];
}

export const collegeKey = (college: string) => college.trim().replace(/\s+/g, " ").toLowerCase();

export async function loadLoreContext(supabase: SupabaseClient, userId: string): Promise<LoreContext> {
  const [{ data: profile }, { data: courses }] = await Promise.all([
    supabase.from("profiles").select("college, visibility").eq("user_id", userId).maybeSingle<{
      college: string | null;
      visibility: string;
    }>(),
    supabase
      .from("courses")
      .select("id, template_id, course_templates(id, code, title)")
      .not("template_id", "is", null)
      .returns<{ id: string; template_id: string; course_templates: { id: string; code: string; title: string } | null }[]>(),
  ]);

  const college = profile?.college?.trim() || null;
  const byCode = new Map<string, LoreGroup>();
  if (college) {
    for (const c of courses ?? []) {
      const t = c.course_templates;
      if (!t) continue;
      const g = byCode.get(t.code);
      if (g) g.courseIds.push(c.id);
      else
        byCode.set(t.code, {
          code: t.code,
          title: t.title,
          templateId: t.id,
          courseIds: [c.id],
          college,
          collegeKey: collegeKey(college),
        });
    }
  }
  return {
    college,
    private: profile?.visibility === "private",
    groups: [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code)),
  };
}

export function findGroup(ctx: LoreContext, code: string): LoreGroup | null {
  return ctx.groups.find((g) => g.code === code) ?? null;
}

/**
 * Every user in a group: profiles at the same college whose courses link a
 * template with this code. Service-role client only.
 */
export async function groupMemberIds(admin: SupabaseClient, group: Pick<LoreGroup, "code" | "collegeKey">): Promise<{
  userIds: string[];
  courseIds: string[];
  privateIds: Set<string>;
}> {
  const { data: templates } = await admin.from("course_templates").select("id").eq("code", group.code);
  const templateIds = (templates ?? []).map((t) => t.id as string);
  if (!templateIds.length) return { userIds: [], courseIds: [], privateIds: new Set() };

  const { data: courses } = await admin.from("courses").select("id, user_id").in("template_id", templateIds).limit(5000);
  const courseIds = (courses ?? []).map((c) => c.id as string);
  const { data: members } = courseIds.length
    ? await admin.from("course_members").select("course_id, user_id").in("course_id", courseIds).limit(10000)
    : { data: [] };
  const candidates = new Set<string>([
    ...(courses ?? []).map((c) => c.user_id as string),
    ...(members ?? []).map((m) => m.user_id as string),
  ]);
  if (!candidates.size) return { userIds: [], courseIds, privateIds: new Set() };

  const { data: profiles } = await admin
    .from("profiles")
    .select("user_id, college, visibility")
    .in("user_id", [...candidates])
    .not("college", "is", null);
  const inGroup = (profiles ?? []).filter((p) => collegeKey(String(p.college)) === group.collegeKey);
  return {
    userIds: inGroup.map((p) => p.user_id as string),
    courseIds,
    privateIds: new Set(inGroup.filter((p) => p.visibility === "private").map((p) => p.user_id as string)),
  };
}

/** Display names for lore cards; private profiles and missing names come back as null. */
export async function displayNames(admin: SupabaseClient, userIds: string[]): Promise<Map<string, string | null>> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Map();
  const { data } = await admin.from("profiles").select("user_id, display_name, username, visibility").in("user_id", ids);
  return new Map(
    (data ?? []).map((p) => [
      p.user_id as string,
      p.visibility === "private" ? null : ((p.display_name as string | null) || (p.username as string | null) || null),
    ]),
  );
}
