import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { VivaSetup, type PastViva } from "@/components/voice/VivaSetup";
import type { VoiceCourse } from "@/components/voice/VoiceTutor";

export const metadata = { title: "Viva" };

export default async function VivaPage({ searchParams }: { searchParams: Promise<{ course?: string }> }) {
  const { course } = await searchParams;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login?redirectTo=/viva");

  const [{ data: courseRows }, { data: stationRows }, { data: vivaRows }] = await Promise.all([
    supabase.from("courses").select("id, name").order("created_at", { ascending: false }),
    supabase
      .from("concepts")
      .select("course_id, name")
      .eq("user_id", user.id)
      .eq("underlying_data->>kind", "station")
      .limit(300),
    supabase
      .from("viva_sessions")
      .select("id, course_id, style, created_at, score, max_score, status")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  const courses: VoiceCourse[] = (courseRows ?? []).map((c) => ({ id: c.id as string, name: c.name as string }));
  const names = new Map(courses.map((c) => [c.id, c.name]));
  const stations: Record<string, string[]> = {};
  for (const s of stationRows ?? []) {
    (stations[s.course_id as string] ??= []).push(s.name as string);
  }
  const past: PastViva[] = (vivaRows ?? []).map((v) => ({
    id: v.id as string,
    courseName: names.get(v.course_id as string) ?? "Course",
    style: v.style as string,
    createdAt: v.created_at as string,
    score: v.score as number | null,
    max: v.max_score as number | null,
    status: v.status as string,
  }));
  const initial = courses.some((c) => c.id === course) ? (course as string) : null;

  return <VivaSetup courses={courses} initialCourseId={initial} stations={stations} past={past} />;
}
