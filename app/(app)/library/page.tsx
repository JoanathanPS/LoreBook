import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { SyllabusPrompt } from "@/components/syllabus/SyllabusPrompt";
import { syllabusDefaults } from "@/lib/colleges";
import { NewCourseForm } from "@/components/syllabus/NewCourseForm";
import { loadCourseContributors } from "@/lib/collab/contributors";
import { averageMasteryByCourse, type CourseMasteryRow } from "@/lib/study/course-mastery";
import { courseLineVar } from "@/lib/course-color";
import { DepotDrop } from "@/components/library/DepotDrop";
import styles from "./page.module.css";

interface CourseRow {
  id: string;
  name: string;
  user_id: string;
  template_id: string | null;
  created_at: string | null;
  documents: { id: string; status: string; created_at: string | null }[] | null;
}

function when(ms: number): string {
  if (!ms) return "Not opened yet";
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const t = (v: string | null | undefined) => (v ? new Date(v).getTime() || 0 : 0);

/** The Depot: every course (line) you ride, and where to drop new material. */
export default async function LibraryPage() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: courses, error }, { data: masteryRows }, { data: threads }, contributors] = await Promise.all([
    supabase
      .from("courses")
      .select("id, name, user_id, template_id, created_at, documents(id, status, created_at)")
      .order("created_at", { ascending: true })
      .returns<CourseRow[]>(),
    supabase
      .from("mastery_scores")
      .select("score, concepts!inner(course_id)")
      .eq("user_id", user.id)
      .returns<CourseMasteryRow[]>(),
    supabase.from("chat_threads").select("course_id, updated_at").eq("user_id", user.id),
    loadCourseContributors(supabase),
  ]);

  const list = courses ?? [];
  // Asked once: gone after an upload, "Not now", or any course with a syllabus.
  const askSyllabus = !error && !user.syllabusAsked && !list.some((c) => c.user_id === user.id && c.template_id);
  const { data: profile } = askSyllabus
    ? await supabase.from("profiles").select("college").eq("user_id", user.id).maybeSingle<{ college: string | null }>()
    : { data: null };
  const mastery = averageMasteryByCourse(masteryRows);
  const lastChat = new Map<string, number>();
  for (const th of threads ?? []) {
    lastChat.set(th.course_id, Math.max(lastChat.get(th.course_id) ?? 0, t(th.updated_at)));
  }

  const rows = list
    .map((c) => {
      const docs = c.documents ?? [];
      const last = Math.max(lastChat.get(c.id) ?? 0, ...docs.map((d) => t(d.created_at)));
      return {
        ...c,
        docs,
        ready: docs.filter((d) => d.status === "ready").length,
        working: docs.filter((d) => d.status !== "ready" && d.status !== "error").length,
        failed: docs.filter((d) => d.status === "error").length,
        last,
        people: contributors.get(c.id)?.size ?? 1,
        mastery: mastery.get(c.id) ?? null,
      };
    })
    .sort((a, b) => b.last - a.last || t(b.created_at) - t(a.created_at));

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>The Depot</h1>
          <p className={styles.sub}>Every course you&rsquo;re riding, and its sources. Drop files anywhere on this page to add them.</p>
        </div>
        <NewCourseForm formClass={styles.newCourse} inputClass={styles.input} buttonClass={styles.primary} />
      </header>

      {askSyllabus && <SyllabusPrompt defaults={syllabusDefaults(profile?.college)} teacher={user.teacher} />}

      {error ? (
        <p className={styles.error} role="alert">
          Couldn&rsquo;t load your courses. Refresh, and if it keeps happening, check the database migrations.
        </p>
      ) : rows.length === 0 ? (
        <section className={styles.empty}>
          <h2>No lines yet</h2>
          <p>Name a course you&rsquo;re studying above. Then drop its slides, notes or recordings in, and ask away.</p>
        </section>
      ) : (
        <ul className={styles.list}>
          {rows.map((c) => (
            <li key={c.id}>
              <Link
                href={`/course/${c.id}`}
                className={styles.row}
                style={{ "--line": courseLineVar(c.id) } as React.CSSProperties}
              >
                <span className={styles.bar} aria-hidden />
                <span className={styles.main}>
                  <span className={styles.name}>
                    {c.name}
                    {c.user_id !== user.id && <span className={styles.tag}>Shared</span>}
                  </span>
                  <span className={styles.meta}>
                    {c.docs.length === 0
                      ? "No sources yet"
                      : `${c.ready} ${c.ready === 1 ? "source" : "sources"}`}
                    {c.working > 0 && <span className={styles.working}> · {c.working} reading</span>}
                    {c.failed > 0 && <span className={styles.failed}> · {c.failed} failed</span>}
                    {c.people > 1 && (
                      <>
                        {" · "}
                        <Users size={12} aria-hidden /> {c.people}
                      </>
                    )}
                  </span>
                </span>
                <span className={styles.mastery} aria-label={c.mastery === null ? "Not started" : `${Math.round(c.mastery * 100)}% mastered`}>
                  <span className={styles.track}>
                    <span className={styles.fill} style={{ width: `${Math.round((c.mastery ?? 0) * 100)}%` }} />
                  </span>
                  <span className={styles.pct}>{c.mastery === null ? "–" : `${Math.round(c.mastery * 100)}%`}</span>
                </span>
                <span className={styles.when}>{when(c.last)}</span>
                <ChevronRight size={18} className={styles.chev} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}

      {rows.length > 0 && <DepotDrop courses={rows.map((c) => ({ id: c.id, name: c.name }))} />}
    </div>
  );
}
