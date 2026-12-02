import Link from "next/link";
import { redirect } from "next/navigation";
import { Radio } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { NewLiveForm, type CourseOption } from "@/components/live/NewLiveForm";
import styles from "@/components/live/live.module.css";

export const metadata = { title: "New live quiz" };

/** Pick a course (and optionally Line map stations); AI drafts the questions. */
export default async function NewLivePage({ searchParams }: { searchParams: Promise<{ course?: string }> }) {
  const { course } = await searchParams;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login?redirectTo=/live/new");

  const [{ data: courses }, { data: stations }] = await Promise.all([
    supabase.from("courses").select("id, name, documents(count)").order("created_at", { ascending: true }),
    supabase
      .from("concepts")
      .select("course_id, name, underlying_data")
      .eq("user_id", user.id)
      .eq("underlying_data->>kind", "station")
      .limit(400),
  ]);

  const byCourse = new Map<string, string[]>();
  for (const s of (stations ?? []) as Array<{ course_id: string; name: string; underlying_data: { order?: number } | null }>) {
    const list = byCourse.get(s.course_id) ?? [];
    list.push(s.name);
    byCourse.set(s.course_id, list);
  }

  const options: CourseOption[] = ((courses ?? []) as Array<{ id: string; name: string; documents: { count: number }[] }>).map(
    (c) => ({
      id: c.id,
      name: c.name,
      documents: c.documents?.[0]?.count ?? 0,
      stations: byCourse.get(c.id) ?? [],
    }),
  );

  return (
    <div className={styles.page}>
      <Link href="/live" className={styles.back}>
        ← Live quiz
      </Link>
      <header className={styles.head}>
        <h1 className={styles.title}>
          <Radio size={30} aria-hidden /> New live quiz
        </h1>
        <p className={styles.sub}>
          LoreBook drafts ten questions from the course sources, each with a short explanation and the page it comes from.
          You can change anything before the game starts.
        </p>
      </header>
      {options.length === 0 ? (
        <div className={styles.empty}>
          <p>You need a course with some sources first.</p>
          <Link href="/library" className={styles.primaryLink}>
            Go to the Depot
          </Link>
        </div>
      ) : (
        <NewLiveForm courses={options} initialCourseId={course} />
      )}
    </div>
  );
}
