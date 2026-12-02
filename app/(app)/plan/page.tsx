import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadPlanData } from "@/lib/study/plan-data";
import { Timetable } from "@/components/plan/Timetable";

/** Timetable: one hour-by-hour plan across every course with an exam coming up. */
export default async function PlanPage() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const data = await loadPlanData(supabase, user.id);
  return <Timetable data={data} />;
}
