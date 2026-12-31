import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminEmail } from "@/lib/admin";
import { TEMPLATE_COLUMNS, patternLabel, templateLabel, type CourseTemplate } from "@/lib/syllabus/types";
import { ApproveAllButton, ApproveListButton, ReviewButtons } from "@/components/syllabus/ReviewButtons";
import styles from "@/components/syllabus/Syllabus.module.css";

export const metadata = { title: "Syllabus review" };

/** Admin review of syllabus templates: bulk-approve official imports, check student uploads one by one. */
export default async function TemplatesAdminPage() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");
  if (!isAdminEmail(user.email)) notFound();

  const admin = createAdminClient();
  const [{ data: drafts }, { count: approved }] = await Promise.all([
    admin
      .from("course_templates")
      .select(TEMPLATE_COLUMNS)
      .eq("status", "draft")
      .order("created_at", { ascending: false })
      .limit(400)
      .returns<CourseTemplate[]>(),
    admin.from("course_templates").select("id", { count: "exact", head: true }).eq("status", "approved"),
  ]);
  const list = drafts ?? [];
  const official = list.filter((t) => t.origin === "official");
  const student = list.filter((t) => t.origin === "student" && t.units.length);
  // Program course lists: courses without topics, grouped by who sent them.
  const lists = new Map<string, CourseTemplate[]>();
  for (const t of list.filter((x) => x.origin === "student" && !x.units.length && x.created_by)) {
    const key = `${t.university}|${t.regulation}|${t.created_by}`;
    lists.set(key, [...(lists.get(key) ?? []), t]);
  }
  const groups = new Map<string, { university: string; regulation: string; count: number }>();
  for (const t of official) {
    const key = `${t.university}|${t.regulation}`;
    const g = groups.get(key) ?? { university: t.university, regulation: t.regulation, count: 0 };
    g.count++;
    groups.set(key, g);
  }

  const card = (t: CourseTemplate, actions: boolean) => (
    <li key={t.id} className={styles.card}>
      <div className={styles.metaRow}>
        <strong style={{ color: "var(--foreground)" }}>
          {t.code} {t.title}
        </strong>
        <span>{templateLabel(t)}</span>
        {t.department && <span>{t.department}</span>}
        {actions && <ReviewButtons id={t.id} />}
      </div>
      {t.exam_pattern && <p className={styles.note}>Exam: {patternLabel(t.exam_pattern)}</p>}
      <ul className={styles.units}>
        {t.units.map((u) => (
          <li key={u.no} className={styles.unit}>
            <details>
              <summary>
                <span className={styles.unitNo}>Unit {u.no}</span>
                <span className={styles.unitTitle}>{u.title}</span>
                {u.hours != null && <span className={styles.unitHours}>{u.hours} h</span>}
              </summary>
              <p className={styles.topics}>{u.topics.join(" · ")}</p>
            </details>
          </li>
        ))}
      </ul>
    </li>
  );

  return (
    <div style={{ maxWidth: "56rem", margin: "0 auto", padding: "2rem 1.25rem 4rem", display: "grid", gap: "1.5rem" }}>
      <header>
        <h1 style={{ margin: 0, fontSize: "1.75rem" }}>Syllabus review</h1>
        <p className={styles.note}>
          {approved ?? 0} approved · {official.length} official drafts · {student.length} student drafts
        </p>
      </header>

      <section style={{ display: "grid", gap: "0.75rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.2rem" }}>Student uploads</h2>
        {student.length ? (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "0.75rem" }}>
            {student.map((t) => card(t, true))}
          </ul>
        ) : (
          <p className={styles.note}>Nothing waiting.</p>
        )}
      </section>

      <section style={{ display: "grid", gap: "0.75rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.2rem" }}>Course lists</h2>
        {[...lists.entries()].map(([key, rows]) => (
          <div key={key} className={styles.card}>
            <div className={styles.metaRow}>
              <strong style={{ color: "var(--foreground)" }}>{templateLabel(rows[0])}</strong>
              <ApproveListButton
                university={rows[0].university}
                regulation={rows[0].regulation}
                createdBy={rows[0].created_by ?? ""}
                count={rows.length}
              />
            </div>
            <details>
              <summary>Show the courses</summary>
              <p className={styles.topics}>{rows.map((t) => `${t.code} ${t.title}`).join(" · ")}</p>
            </details>
          </div>
        ))}
        {!lists.size && <p className={styles.note}>Nothing waiting.</p>}
      </section>

      <section style={{ display: "grid", gap: "0.75rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.2rem" }}>Official imports</h2>
        {[...groups.values()].map((g) => (
          <ApproveAllButton key={`${g.university}|${g.regulation}`} {...g} />
        ))}
        {official.length ? (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "0.75rem" }}>
            {official.slice(0, 60).map((t) => card(t, true))}
          </ul>
        ) : (
          <p className={styles.note}>Nothing waiting.</p>
        )}
        {official.length > 60 && <p className={styles.note}>Showing 60 of {official.length}. Spot-check, then approve all.</p>}
      </section>
    </div>
  );
}
