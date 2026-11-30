import type { SupabaseClient } from "@supabase/supabase-js";

export interface ShellCourse {
  id: string;
  name: string;
  isOwner: boolean;
}

export interface ShellThread {
  id: string;
  courseId: string;
  title: string;
  updatedAt: string;
}

/** Most threads the rail loads at once; older ones stay reachable per course. */
const THREAD_LIMIT = 80;

/**
 * Courses and recent chat threads for the app rail. Threads degrade to an
 * empty list if the chat_threads table isn't there yet (migration 0025), so
 * the shell never takes a page down with it.
 */
export async function loadShell(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ courses: ShellCourse[]; threads: ShellThread[] }> {
  const [coursesRes, threadsRes] = await Promise.all([
    supabase.from("courses").select("id, name, user_id").order("created_at", { ascending: true }),
    supabase
      .from("chat_threads")
      .select("id, course_id, title, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(THREAD_LIMIT),
  ]);

  const courses: ShellCourse[] = (coursesRes.data ?? []).map((c) => ({
    id: c.id as string,
    name: c.name as string,
    isOwner: c.user_id === userId,
  }));

  const threads: ShellThread[] = threadsRes.error
    ? []
    : (threadsRes.data ?? []).map((t) => ({
        id: t.id as string,
        courseId: t.course_id as string,
        title: t.title as string,
        updatedAt: t.updated_at as string,
      }));

  return { courses, threads };
}
