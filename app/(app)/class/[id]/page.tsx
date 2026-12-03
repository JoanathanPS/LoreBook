import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Download, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import {
  getTeacherClass,
  gradedPercent,
  isInactive,
  loadClassDashboard,
  vivaPercent,
  INACTIVE_DAYS,
  TEACHER_SEES,
} from "@/lib/class/load";
import {
  AssignForm,
  ClassInvite,
  DeleteAssignmentButton,
  OverrideForm,
  RemoveStudentButton,
  RosterEditor,
} from "@/components/class/TeacherControls";
import styles from "@/components/class/class.module.css";

export const metadata = { title: "Class" };
export const dynamic = "force-dynamic";

const pct = (v: number | null | undefined) => (v == null ? "–" : `${Math.round(v * 100)}%`);
const when = (v: string | null) => {
  if (!v) return "Never";
  const days = Math.floor((Date.now() - new Date(v).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
};
const dueLabel = (v: string | null) =>
  v ? new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : "No due date";
const tone = (v: number | null) => (v == null ? "" : v >= 0.7 ? styles.ok : v >= 0.4 ? styles.warn : styles.bad);

/** The teacher's class dashboard. */
export default async function ClassPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect(`/login?redirectTo=/class/${id}`);
  const cls = await getTeacherClass(supabase, user.id, id);
  if (!cls) notFound();

  const d = await loadClassDashboard(cls);
  const names = new Map(d.students.map((s) => [s.userId, s.name]));
  const inactive = d.students.filter((s) => isInactive(s.lastActive));
  const classMastery = d.students.map((s) => s.mastery).filter((v): v is number => v != null);
  const weak = [...d.stations].filter((s) => s.checked > 0).sort((a, b) => a.avg - b.avg);
  const openAssignments = d.assignments.filter((a) => !a.dueAt || new Date(a.dueAt).getTime() > Date.now());
  const rosterText = d.roster.map((r) => (r.rollNo ? `${r.name}, ${r.rollNo}` : r.name)).join("\n");

  return (
    <div className={styles.page}>
      <Link href={`/course/${id}`} className={styles.muted} style={{ display: "inline-flex", gap: 6, alignItems: "center", textDecoration: "none" }}>
        <ArrowLeft size={14} /> Course
      </Link>
      <div className={styles.titleRow} style={{ marginTop: "0.75rem" }}>
        <div>
          <p className={styles.eyebrow}>Class</p>
          <h1 className={styles.title}>{cls.courseName}</h1>
        </div>
        <div className={styles.actions}>
          <Button variant="outline" render={<Link href={`/live/new?course=${id}`} />} nativeButton={false}>
            <Radio /> Run a Live quiz
          </Button>
          <Button render={<a href={`/api/class/${id}/csv`} download />} nativeButton={false}>
            <Download /> Download marks (CSV)
          </Button>
        </div>
      </div>

      <nav className={styles.nav} aria-label="Class sections">
        <a href="#students">Students</a>
        <a href="#topics">Weak topics</a>
        <a href="#assignments">Assignments</a>
        <a href="#results">Results</a>
        <a href="#overrides">Review answers</a>
        <a href="#invite">Invite</a>
        <a href="#roster">Class list</a>
      </nav>

      <div className={styles.stats}>
        <div className={styles.stat}>
          <span className={styles.statValue} data-testid="student-count">{d.students.length}</span>
          <span className={styles.statLabel}>students joined</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statValue}>{d.students.length - inactive.length}</span>
          <span className={styles.statLabel}>active in the last {INACTIVE_DAYS} days</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statValue}>{classMastery.length ? pct(classMastery.reduce((a, b) => a + b, 0) / classMastery.length) : "–"}</span>
          <span className={styles.statLabel}>class mastery</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statValue}>{openAssignments.length}</span>
          <span className={styles.statLabel}>open assignments</span>
        </div>
      </div>

      {d.students.length === 0 && (
        <section className={styles.section}>
          <ClassInvite courseId={id} code={cls.joinCode} />
        </section>
      )}

      <section id="students" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2>Students</h2>
          {inactive.length > 0 && (
            <span className={styles.muted}>
              {inactive.length} inactive for {INACTIVE_DAYS}+ days
            </span>
          )}
        </div>
        {d.students.length ? (
          <div className={styles.tableWrap}>
            <table className={styles.table} data-testid="students-table">
              <thead>
                <tr>
                  <th>Roll no</th>
                  <th>Name</th>
                  <th>Last active</th>
                  <th className={styles.num}>Mastery</th>
                  <th className={styles.num}>Done</th>
                  <th aria-label="Remove" />
                </tr>
              </thead>
              <tbody>
                {d.students.map((s) => {
                  const done = d.assignments.filter((a) => d.completion[a.id]?.[s.userId]?.done).length;
                  return (
                    <tr key={s.userId}>
                      <td>{s.rollNo ?? "–"}</td>
                      <td>
                        {s.name}
                        {s.username && <span className={styles.muted}> @{s.username}</span>}
                      </td>
                      <td>
                        {isInactive(s.lastActive) ? <span className={`${styles.pill} ${styles.warn}`}>{when(s.lastActive)}</span> : when(s.lastActive)}
                      </td>
                      <td className={styles.num}>
                        <span className={`${styles.pill} ${tone(s.mastery)}`}>{pct(s.mastery)}</span>
                      </td>
                      <td className={styles.num}>
                        {done}/{d.assignments.length}
                      </td>
                      <td>
                        <RemoveStudentButton courseId={id} userId={s.userId} name={s.name} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={styles.hint}>Nobody has joined yet. Share the class code above.</p>
        )}
        {d.roster.length > 0 && (
          <p className={styles.hint}>
            {d.roster.filter((r) => !r.userId).length} of {d.roster.length} names on the class list haven&apos;t joined:{" "}
            {d.roster
              .filter((r) => !r.userId)
              .slice(0, 12)
              .map((r) => r.name)
              .join(", ")}
            {d.roster.filter((r) => !r.userId).length > 12 ? "…" : ""}
          </p>
        )}
      </section>

      <section id="topics" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2>Weak topics</h2>
          <span className={styles.muted}>Class average mastery per Line map station, weakest first</span>
        </div>
        {weak.length ? (
          <div className={styles.card}>
            <ul className={styles.bars}>
              {weak.slice(0, 12).map((s) => (
                <li key={s.name} className={styles.bar}>
                  <span className={styles.barName} title={s.name}>
                    {s.name}
                  </span>
                  <span className={styles.track} aria-hidden>
                    <span className={styles.fill} style={{ width: `${Math.round(s.avg * 100)}%` }} />
                  </span>
                  <span className={styles.muted}>
                    {pct(s.avg)} · {s.checked} {s.checked === 1 ? "student" : "students"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className={styles.hint}>Shows up once students practise (quizzes, flashcards, vivas) on their Line map.</p>
        )}
      </section>

      <section id="assignments" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2>Assignments</h2>
        </div>
        <AssignForm courseId={id} quizzes={d.quizzes} decks={d.decks} stations={d.stations.map((s) => s.name)} />
        {d.assignments.length > 0 && (
          <div className={styles.tableWrap} style={{ marginTop: "0.75rem" }}>
            <table className={styles.table} data-testid="assignments-table">
              <thead>
                <tr>
                  <th>Assignment</th>
                  <th>Due</th>
                  <th className={styles.num}>Finished</th>
                  <th>Not yet</th>
                  <th aria-label="Delete" />
                </tr>
              </thead>
              <tbody>
                {d.assignments.map((a) => {
                  const c = d.completion[a.id] ?? {};
                  const doneIds = d.students.filter((s) => c[s.userId]?.done);
                  const notYet = d.students.filter((s) => !c[s.userId]?.done);
                  const overdue = a.dueAt && new Date(a.dueAt).getTime() < Date.now();
                  return (
                    <tr key={a.id}>
                      <td>
                        <span className={styles.pill}>{a.kind}</span> {a.title}
                      </td>
                      <td>{overdue ? <span className={`${styles.pill} ${styles.bad}`}>{dueLabel(a.dueAt)}</span> : dueLabel(a.dueAt)}</td>
                      <td className={styles.num}>
                        {doneIds.length}/{d.students.length}
                      </td>
                      <td style={{ whiteSpace: "normal", minWidth: "12rem" }}>
                        {notYet.length ? notYet.map((s) => s.name).join(", ") : <span className={`${styles.pill} ${styles.ok}`}>Everyone</span>}
                      </td>
                      <td>
                        <DeleteAssignmentButton courseId={id} id={a.id} title={a.title} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="results" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2>Results</h2>
          <span className={styles.muted}>Live quizzes run in this course, vivas and graded answers</span>
        </div>
        {d.students.length > 0 && (d.live.length > 0 || d.vivas.length > 0 || d.graded.length > 0) ? (
          <div className={styles.tableWrap}>
            <table className={styles.table} data-testid="results-table">
              <thead>
                <tr>
                  <th>Name</th>
                  {d.live.slice(0, 6).map((g) => (
                    <th key={g.gameId} className={styles.num} title={g.title}>
                      {g.title.length > 18 ? `${g.title.slice(0, 18)}…` : g.title} /{g.questions}
                    </th>
                  ))}
                  <th className={styles.num}>Viva avg</th>
                  <th className={styles.num}>Graded avg</th>
                </tr>
              </thead>
              <tbody>
                {d.students.map((s) => {
                  const v = d.vivas.filter((x) => x.userId === s.userId).map(vivaPercent).filter((x): x is number => x != null);
                  const g = d.graded.filter((x) => x.userId === s.userId).map(gradedPercent);
                  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
                  return (
                    <tr key={s.userId}>
                      <td>{s.name}</td>
                      {d.live.slice(0, 6).map((game) => (
                        <td key={game.gameId} className={styles.num}>
                          {s.userId in game.byStudent ? game.byStudent[s.userId] : "–"}
                        </td>
                      ))}
                      <td className={styles.num}>
                        {pct(avg(v))} {v.length > 0 && <span className={styles.muted}>({v.length})</span>}
                      </td>
                      <td className={styles.num}>
                        {pct(avg(g))} {g.length > 0 && <span className={styles.muted}>({g.length})</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={styles.hint}>
            Run a Live quiz from this course, assign a viva, or have students grade answers here. Results land in this table and in the
            CSV.
          </p>
        )}
      </section>

      <section id="overrides" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2>Review answers</h2>
          <span className={styles.muted}>Change any AI mark. Students see your mark and note.</span>
        </div>
        {d.vivas.length === 0 && d.graded.length === 0 ? (
          <p className={styles.hint}>Vivas and graded answers from your students show up here.</p>
        ) : (
          <ul className={styles.items}>
            {d.vivas.slice(0, 40).map((v) => (
              <li key={v.id}>
                <details className={styles.item}>
                  <summary>
                    <span className={styles.itemName}>{names.get(v.userId) ?? "Student"}</span>
                    <span className={styles.pill}>Viva{v.focus ? `: ${v.focus}` : ""}</span>
                    <span className={`${styles.pill} ${tone(vivaPercent(v))}`}>{pct(vivaPercent(v))}</span>
                    {v.turns.some((t) => t.teacherScore != null) && <span className={styles.pill}>re-marked</span>}
                    <span className={styles.muted}>{when(v.createdAt)}</span>
                  </summary>
                  {v.turns.map((t) => (
                    <div key={t.id} className={styles.turn}>
                      <p className={styles.q}>{t.question}</p>
                      <p className={styles.a}>{t.answer || "(no answer)"}</p>
                      {t.max ? (
                        <OverrideForm courseId={id} kind="viva" id={t.id} max={t.max} aiScore={t.score} current={t.teacherScore} note={t.teacherNote} />
                      ) : null}
                    </div>
                  ))}
                </details>
              </li>
            ))}
            {d.graded.slice(0, 60).map((g) => (
              <li key={g.id}>
                <details className={styles.item}>
                  <summary>
                    <span className={styles.itemName}>{names.get(g.userId) ?? "Student"}</span>
                    <span className={styles.pill}>{g.source === "mock" ? "Mock paper" : "Graded answer"}</span>
                    <span className={`${styles.pill} ${tone(gradedPercent(g))}`}>
                      {g.teacherMarks ?? g.awarded}/{g.max}
                    </span>
                    {g.teacherMarks != null && <span className={styles.pill}>re-marked</span>}
                    <span className={styles.muted}>{when(g.createdAt)}</span>
                  </summary>
                  <div className={styles.turn}>
                    <p className={styles.q}>{g.question}</p>
                    <p className={styles.a}>{g.answer}</p>
                    {g.summary && <p className={styles.a}>AI: {g.summary}</p>}
                    <OverrideForm courseId={id} kind="grade" id={g.id} max={g.max} aiScore={g.awarded} current={g.teacherMarks} note={g.teacherNote} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      {d.students.length > 0 && (
        <section id="invite" className={styles.section}>
          <div className={styles.sectionHead}>
            <h2>Invite</h2>
          </div>
          <ClassInvite courseId={id} code={cls.joinCode} />
        </section>
      )}

      <section id="roster" className={styles.section}>
        <div className={styles.sectionHead}>
          <h2>Class list</h2>
          <span className={styles.muted}>Optional. Names and roll numbers go in the CSV.</span>
        </div>
        <RosterEditor courseId={id} initialText={rosterText} initialRequired={cls.rosterRequired} claimed={d.roster.filter((r) => r.userId).length} />
      </section>

      <section className={styles.section}>
        <details className={`${styles.card} ${styles.sees}`}>
          <summary>What you can see about students</summary>
          <ul>
            {TEACHER_SEES.map((s) => (
              <li key={s}>{s}</li>
            ))}
            <li>Not their chats with LoreBook, and nothing from their other courses.</li>
          </ul>
        </details>
      </section>
    </div>
  );
}
