import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ASSIGNMENT_COLUMNS, getClassForStudent, loadCompletion, mapAssignment, TEACHER_NEVER_SEES, TEACHER_SEES } from "@/lib/class/load";
import styles from "./class.module.css";

const due = (v: string | null) =>
  v ? `due ${new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}` : null;

/**
 * Shown to a student in a class course: who teaches it, what's assigned and
 * done, marks the teacher changed, and exactly what the teacher can see.
 */
export async function ClassPanel({
  supabase,
  courseId,
  userId,
  teacherName,
}: {
  supabase: SupabaseClient;
  courseId: string;
  userId: string;
  teacherName: string | null;
}) {
  const cls = await getClassForStudent(supabase, courseId);
  if (!cls || cls.teacher_id === userId) return null;

  const [{ data: rows }, { data: vivaMarks }, { data: gradeMarks }] = await Promise.all([
    supabase.from("class_assignments").select(ASSIGNMENT_COLUMNS).eq("course_id", courseId).order("created_at", { ascending: false }).limit(20),
    supabase
      .from("viva_turns")
      .select("id, question, score, max_score, teacher_score, teacher_note, viva_sessions!inner(course_id, user_id)")
      .eq("viva_sessions.course_id", courseId)
      .eq("viva_sessions.user_id", userId)
      .not("teacher_score", "is", null)
      .limit(10),
    supabase
      .from("grading_attempts")
      .select("id, question, awarded_marks, max_marks, teacher_marks, teacher_note")
      .eq("course_id", courseId)
      .eq("user_id", userId)
      .not("teacher_marks", "is", null)
      .limit(10),
  ]);
  const assignments = (rows ?? []).map(mapAssignment);
  const completion = await loadCompletion(supabase, courseId, assignments, [userId]);
  const remarks = [
    ...(vivaMarks ?? []).map((t) => ({
      id: t.id as string,
      q: t.question as string,
      ai: `${t.score ?? "–"}/${t.max_score ?? "–"}`,
      teacher: `${t.teacher_score}/${t.max_score ?? "–"}`,
      note: (t.teacher_note as string | null) ?? null,
    })),
    ...(gradeMarks ?? []).map((g) => ({
      id: g.id as string,
      q: g.question as string,
      ai: `${g.awarded_marks}/${g.max_marks}`,
      teacher: `${g.teacher_marks}/${g.max_marks}`,
      note: (g.teacher_note as string | null) ?? null,
    })),
  ];

  const startHref = (a: (typeof assignments)[number]) => {
    if (a.kind === "quiz" && a.artifactId) return `/study/quiz/${a.artifactId}`;
    if (a.kind === "viva") return `/viva?course=${courseId}`;
    if (a.kind === "flashcards" && a.artifactId) return `/study/flashcards/${a.artifactId}`;
    return `/chat/${courseId}`;
  };

  return (
    <section className={styles.panel} aria-labelledby="class-panel" data-testid="class-panel">
      <div className={styles.panelHead}>
        <h2 id="class-panel">Class with {teacherName ?? "your teacher"}</h2>
        <span className={styles.muted}>
          {assignments.length ? `${assignments.filter((a) => completion[a.id]?.[userId]?.done).length}/${assignments.length} done` : "Nothing assigned yet"}
        </span>
      </div>
      {assignments.length > 0 && (
        <ul className={styles.todo}>
          {assignments.map((a) => {
            const c = completion[a.id]?.[userId];
            const late = !c?.done && a.dueAt && new Date(a.dueAt).getTime() < Date.now();
            return (
              <li key={a.id}>
                <span className={styles.pill}>{a.kind}</span>
                <span className={styles.todoTitle}>
                  {a.title}
                  {a.kind === "viva" && a.focus ? <span className={styles.muted}> · {a.focus}</span> : null}
                </span>
                {due(a.dueAt) && <span className={`${styles.muted}`}>{due(a.dueAt)}</span>}
                {c?.done ? (
                  <span className={`${styles.pill} ${styles.ok}`}>Done</span>
                ) : (
                  <>
                    {late && <span className={`${styles.pill} ${styles.bad}`}>Late</span>}
                    {a.kind === "flashcards" && <span className={styles.muted}>{c?.value ?? 0}/{a.minCards} cards</span>}
                    <Link href={startHref(a)} className={styles.start}>
                      Start
                    </Link>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {remarks.length > 0 && (
        <div className={styles.sees}>
          <strong>Re-marked by your teacher</strong>
          <ul>
            {remarks.map((r) => (
              <li key={r.id}>
                {r.q.length > 80 ? `${r.q.slice(0, 80)}…` : r.q}: <s className={styles.muted}>{r.ai}</s> → <strong>{r.teacher}</strong>
                {r.note ? ` · ${r.note}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className={styles.sees}>
        <summary>What your teacher sees</summary>
        <ul>
          {TEACHER_SEES.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <p className={styles.muted} style={{ margin: "0.5rem 0 0" }}>
          Never: {TEACHER_NEVER_SEES.join(", ").toLowerCase()}.
        </p>
      </details>
    </section>
  );
}
