import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { VoiceTutor, type VoiceCourse } from "@/components/voice/VoiceTutor";

export const metadata = { title: "Voice tutor" };

export default async function VoicePage({ searchParams }: { searchParams: Promise<{ course?: string }> }) {
  const { course } = await searchParams;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login?redirectTo=/voice");

  // RLS returns the courses the user owns or is a member of.
  const { data } = await supabase.from("courses").select("id, name").order("created_at", { ascending: false });
  const courses: VoiceCourse[] = (data ?? []).map((c) => ({ id: c.id as string, name: c.name as string }));
  const initial = courses.some((c) => c.id === course) ? (course as string) : null;

  return <VoiceTutor courses={courses} initialCourseId={initial} />;
}
