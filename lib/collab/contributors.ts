import type { SupabaseClient } from "@supabase/supabase-js";

/** course id → (user id → display name) for every course the caller is in. */
export type CourseContributors = Map<string, Map<string, string>>;

interface ContributorRow {
  course_id: string;
  user_id: string;
  display_name: string;
}

/**
 * Display names of the caller's fellow course members, from the
 * get_my_course_contributors() RPC (migration 0021). Returns an empty map if
 * the RPC fails (for example before the migration is applied), so callers
 * degrade to generic "a classmate" labels instead of failing the page.
 */
export async function loadCourseContributors(supabase: SupabaseClient): Promise<CourseContributors> {
  const byCourse: CourseContributors = new Map();
  const { data, error } = await supabase.rpc("get_my_course_contributors");
  if (error) {
    console.warn("[contributors] get_my_course_contributors failed:", error.message);
    return byCourse;
  }
  for (const row of (data ?? []) as ContributorRow[]) {
    let people = byCourse.get(row.course_id);
    if (!people) {
      people = new Map();
      byCourse.set(row.course_id, people);
    }
    people.set(row.user_id, row.display_name);
  }
  return byCourse;
}
