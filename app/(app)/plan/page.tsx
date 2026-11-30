import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** Temporary: until the all-courses timetable lands, open the newest course's plan. */
export default async function PlanIndex() {
  const supabase = await createClient();
  const { data } = await supabase.from("courses").select("id").order("created_at", { ascending: false }).limit(1);
  redirect(data?.[0] ? `/plan/${data[0].id}` : "/library");
}
