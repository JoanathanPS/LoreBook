import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Teacher view data. A class is a course the teacher owns with a `classes`
 * row. Everything here reads classmates' rows with the service role, so every
 * entry point first proves the caller owns the class (getTeacherClass).
 *
 * What a teacher may see (and what students are told in the "Your teacher
 * sees" panel): who joined and when, last activity in this course, mastery
 * per Line map station, Live quiz results for this course, Viva scores and
 * answers, graded answers (photo and mock paper), assignment completion.
 * Never chat text, never other courses.
 */

export const TEACHER_SEES = [
  "Your name, roll number and when you joined",
  "When you last studied in this course",
  "Your mastery of each Line map station",
  "Your Live quiz, Viva and graded-answer marks in this course, with your answers",
  "Which assignments you finished",
];
export const TEACHER_NEVER_SEES = ["Your chats with LoreBook", "Your other courses"];

export type AssignmentKind = "quiz" | "viva" | "flashcards";

export interface ClassRow {
  courseId: string;
  courseName: string;
  teacherId: string;
  joinCode: string;
  rosterRequired: boolean;
}

export interface Assignment {
  id: string;
  kind: AssignmentKind;
  title: string;
  artifactId: string | null;
  focus: string | null;
  minCards: number;
  dueAt: string | null;
  createdAt: string;
}

export interface Completion {
  done: boolean;
  /** Quiz: best score 0–1. Viva: score 0–1. Flashcards: cards reviewed. */
  value: number | null;
}

export interface Student {
  userId: string;
  name: string;
  username: string | null;
  rollNo: string | null;
  joinedAt: string;
  lastActive: string | null;
  mastery: number | null;
}

export interface RosterEntry {
  id: string;
  name: string;
  rollNo: string | null;
  userId: string | null;
}

export interface StationStat {
  name: string;
  order: number;
  avg: number;
  checked: number;
  /** userId → 0–1 */
  byStudent: Record<string, number>;
}

export interface LiveResult {
  gameId: string;
  title: string;
  finishedAt: string | null;
  questions: number;
  /** userId → correct answers */
  byStudent: Record<string, number>;
}

export interface VivaTurn {
  id: string;
  question: string;
  answer: string;
  score: number | null;
  max: number | null;
  teacherScore: number | null;
  teacherNote: string | null;
}

export interface VivaResult {
  id: string;
  userId: string;
  createdAt: string;
  score: number | null;
  max: number | null;
  focus: string | null;
  turns: VivaTurn[];
}

export interface GradedAnswer {
  id: string;
  userId: string;
  source: "photo" | "mock";
  question: string;
  answer: string;
  awarded: number;
  max: number;
  summary: string;
  teacherMarks: number | null;
  teacherNote: string | null;
  createdAt: string;
}

export interface ClassDashboard {
  cls: ClassRow;
  students: Student[];
  roster: RosterEntry[];
  stations: StationStat[];
  live: LiveResult[];
  vivas: VivaResult[];
  graded: GradedAnswer[];
  assignments: Assignment[];
  /** assignmentId → userId → completion */
  completion: Record<string, Record<string, Completion>>;
  quizzes: { id: string; title: string }[];
  decks: { id: string; title: string }[];
}

const DAY = 86_400_000;
export const INACTIVE_DAYS = 7;

export function isInactive(lastActive: string | null, now = Date.now()) {
  return !lastActive || now - new Date(lastActive).getTime() > INACTIVE_DAYS * DAY;
}

/** The class if the caller owns it, else null. Uses the caller's own client (RLS). */
export async function getTeacherClass(supabase: SupabaseClient, userId: string, courseId: string): Promise<ClassRow | null> {
  const [{ data: course }, { data: cls }] = await Promise.all([
    supabase.from("courses").select("id, name, user_id").eq("id", courseId).maybeSingle(),
    supabase.from("classes").select("course_id, teacher_id, join_code, roster_required").eq("course_id", courseId).maybeSingle(),
  ]);
  if (!course || !cls || course.user_id !== userId || cls.teacher_id !== userId) return null;
  return {
    courseId,
    courseName: course.name as string,
    teacherId: userId,
    joinCode: cls.join_code as string,
    rosterRequired: !!cls.roster_required,
  };
}

/** The class a course belongs to, as its student sees it (RLS: participants only). */
export async function getClassForStudent(supabase: SupabaseClient, courseId: string) {
  const { data } = await supabase
    .from("classes")
    .select("course_id, teacher_id, join_code")
    .eq("course_id", courseId)
    .maybeSingle();
  return data as { course_id: string; teacher_id: string; join_code: string } | null;
}

export function mapAssignment(r: Record<string, unknown>): Assignment {
  return {
    id: r.id as string,
    kind: r.kind as AssignmentKind,
    title: r.title as string,
    artifactId: (r.artifact_id as string | null) ?? null,
    focus: (r.focus as string | null) ?? null,
    minCards: Number(r.min_cards ?? 10),
    dueAt: (r.due_at as string | null) ?? null,
    createdAt: r.created_at as string,
  };
}

export const ASSIGNMENT_COLUMNS = "id, kind, title, artifact_id, focus, min_cards, due_at, created_at";

/**
 * Completion of each assignment for each user. Works with the service role
 * (teacher dashboard, many users) or a student's own client (their rows only).
 */
export async function loadCompletion(
  db: SupabaseClient,
  courseId: string,
  assignments: Assignment[],
  userIds: string[],
): Promise<Record<string, Record<string, Completion>>> {
  const out: Record<string, Record<string, Completion>> = {};
  for (const a of assignments) out[a.id] = {};
  if (!assignments.length || !userIds.length) return out;
  const since = assignments.map((a) => a.createdAt).sort()[0];

  const kinds = new Set(assignments.map((a) => a.kind));
  const { data: artifacts } = await db
    .from("study_artifacts")
    .select("id, kind")
    .eq("course_id", courseId)
    .in("kind", ["quiz", "flashcard_deck"]);
  const quizIds = (artifacts ?? []).filter((a) => a.kind === "quiz").map((a) => a.id as string);
  const deckIds = (artifacts ?? []).filter((a) => a.kind === "flashcard_deck").map((a) => a.id as string);

  const [quizRes, vivaRes, cardRes] = await Promise.all([
    kinds.has("quiz") && quizIds.length
      ? db.from("quiz_attempts").select("quiz_id, user_id, score, taken_at").in("user_id", userIds).in("quiz_id", quizIds).gte("taken_at", since)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    kinds.has("viva")
      ? db
          .from("viva_sessions")
          .select("user_id, score, max_score, created_at, status")
          .eq("course_id", courseId)
          .eq("status", "done")
          .in("user_id", userIds)
          .gte("created_at", since)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    kinds.has("flashcards") && deckIds.length
      ? db.from("flashcard_reviews").select("user_id, card_id, reviewed_at").in("user_id", userIds).in("deck_id", deckIds).gte("reviewed_at", since).limit(20000)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const quizzes = (quizRes.data ?? []) as { quiz_id: string; user_id: string; score: number; taken_at: string }[];
  const vivas = (vivaRes.data ?? []) as { user_id: string; score: number | null; max_score: number | null; created_at: string }[];
  const cards = (cardRes.data ?? []) as { user_id: string; card_id: string; reviewed_at: string }[];

  for (const a of assignments) {
    for (const uid of userIds) {
      let c: Completion = { done: false, value: null };
      if (a.kind === "quiz") {
        const mine = quizzes.filter(
          (q) => q.user_id === uid && q.taken_at >= a.createdAt && (!a.artifactId || q.quiz_id === a.artifactId),
        );
        if (mine.length) c = { done: true, value: Math.max(...mine.map((q) => normScore(q.score))) };
      } else if (a.kind === "viva") {
        const mine = vivas.filter((v) => v.user_id === uid && v.created_at >= a.createdAt);
        if (mine.length) {
          const best = Math.max(...mine.map((v) => (v.max_score ? Number(v.score ?? 0) / Number(v.max_score) : 0)));
          c = { done: true, value: best };
        }
      } else {
        const n = new Set(cards.filter((r) => r.user_id === uid && r.reviewed_at >= a.createdAt).map((r) => r.card_id)).size;
        c = { done: n >= a.minCards, value: n };
      }
      out[a.id][uid] = c;
    }
  }
  return out;
}

/** quiz_attempts.score is stored either as 0–1 or as 0–100. */
function normScore(s: number) {
  const n = Number(s);
  return n > 1 ? n / 100 : n;
}

/** Everything the class dashboard and the CSV need. Caller must own the class. */
export async function loadClassDashboard(cls: ClassRow): Promise<ClassDashboard> {
  const db = createAdminClient();
  const courseId = cls.courseId;

  const [{ data: members }, { data: rosterRows }, { data: assignmentRows }, { data: artifactRows }] = await Promise.all([
    db.from("course_members").select("user_id, created_at").eq("course_id", courseId),
    db.from("class_roster").select("id, name, roll_no, user_id").eq("course_id", courseId).order("name"),
    db.from("class_assignments").select(ASSIGNMENT_COLUMNS).eq("course_id", courseId).order("created_at", { ascending: false }),
    db
      .from("study_artifacts")
      .select("id, kind, title, status")
      .eq("course_id", courseId)
      .in("kind", ["quiz", "flashcard_deck"])
      .order("created_at", { ascending: false }),
  ]);
  const userIds = (members ?? []).map((m) => m.user_id as string).filter((id) => id !== cls.teacherId);
  const roster: RosterEntry[] = (rosterRows ?? []).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    rollNo: (r.roll_no as string | null) ?? null,
    userId: (r.user_id as string | null) ?? null,
  }));
  const assignments = (assignmentRows ?? []).map(mapAssignment);
  const quizzes = (artifactRows ?? []).filter((a) => a.kind === "quiz" && a.status !== "failed").map((a) => ({ id: a.id as string, title: (a.title as string) || "Quiz" }));
  const decks = (artifactRows ?? []).filter((a) => a.kind === "flashcard_deck" && a.status !== "failed").map((a) => ({ id: a.id as string, title: (a.title as string) || "Flashcards" }));

  const none = Promise.resolve({ data: [] as Record<string, unknown>[] });
  const [profilesRes, conceptsRes, gamesRes, vivasRes, gradedRes, completion] = await Promise.all([
    userIds.length ? db.from("profiles").select("user_id, display_name, username").in("user_id", userIds) : none,
    userIds.length
      ? db
          .from("concepts")
          .select("id, user_id, name, parent_id, underlying_data")
          .eq("course_id", courseId)
          .in("user_id", userIds)
          .in("underlying_data->>kind", ["station", "stop"])
          .limit(10000)
      : none,
    db.from("live_games").select("id, title, finished_at").eq("course_id", courseId).eq("status", "finished").order("finished_at", { ascending: false }).limit(30),
    userIds.length
      ? db
          .from("viva_sessions")
          .select("id, user_id, created_at, score, max_score, focus")
          .eq("course_id", courseId)
          .eq("status", "done")
          .in("user_id", userIds)
          .order("created_at", { ascending: false })
          .limit(200)
      : none,
    userIds.length
      ? db
          .from("grading_attempts")
          .select("id, user_id, source, question, answer_transcript, awarded_marks, max_marks, summary, teacher_marks, teacher_note, created_at")
          .eq("course_id", courseId)
          .in("user_id", userIds)
          .order("created_at", { ascending: false })
          .limit(300)
      : none,
    loadCompletion(db, courseId, assignments, userIds),
  ]);

  // Names: the claimed class-list name wins, then profile, then auth metadata.
  const profiles = new Map((profilesRes.data ?? []).map((p) => [p.user_id as string, p]));
  const rosterByUser = new Map(roster.filter((r) => r.userId).map((r) => [r.userId as string, r]));
  const metaNames = new Map<string, string>();
  const missing = userIds.filter((id) => !rosterByUser.has(id) && !profiles.get(id)?.display_name);
  await Promise.all(
    missing.slice(0, 100).map(async (id) => {
      const { data } = await db.auth.admin.getUserById(id);
      const meta = (data.user?.user_metadata ?? {}) as Record<string, unknown>;
      const n = [meta.full_name, meta.name].find((v): v is string => typeof v === "string" && !!v.trim());
      if (n) metaNames.set(id, n);
    }),
  );

  // Mastery per station: each student has their own Line map, matched by name.
  const concepts = (conceptsRes.data ?? []) as {
    id: string;
    user_id: string;
    name: string;
    parent_id: string | null;
    underlying_data: Record<string, unknown> | null;
  }[];
  const conceptIds = concepts.map((c) => c.id);
  const scores = new Map<string, number>();
  const touched = new Map<string, string>();
  for (let i = 0; i < conceptIds.length; i += 300) {
    const { data } = await db
      .from("mastery_scores")
      .select("concept_id, user_id, score, updated_at")
      .in("concept_id", conceptIds.slice(i, i + 300));
    for (const r of data ?? []) {
      scores.set(r.concept_id as string, Number(r.score));
      const u = r.user_id as string;
      const at = r.updated_at as string;
      if (!touched.get(u) || touched.get(u)! < at) touched.set(u, at);
    }
  }
  const stationMap = new Map<string, StationStat>();
  const studentAvg = new Map<string, number[]>();
  for (const st of concepts.filter((c) => c.underlying_data?.kind === "station")) {
    const parts = [st, ...concepts.filter((c) => c.parent_id === st.id)].map((c) => scores.get(c.id)).filter((v): v is number => v != null);
    if (!parts.length) continue;
    const m = parts.reduce((a, b) => a + b, 0) / parts.length;
    const key = st.name.trim().toLowerCase();
    const stat = stationMap.get(key) ?? { name: st.name, order: Number(st.underlying_data?.order ?? 0), avg: 0, checked: 0, byStudent: {} };
    stat.byStudent[st.user_id] = m;
    stationMap.set(key, stat);
    (studentAvg.get(st.user_id) ?? studentAvg.set(st.user_id, []).get(st.user_id)!).push(m);
  }
  const stations = [...stationMap.values()]
    .map((s) => {
      const vals = Object.values(s.byStudent);
      return { ...s, checked: vals.length, avg: vals.reduce((a, b) => a + b, 0) / vals.length };
    })
    .sort((a, b) => a.order - b.order);

  // Live quiz results for games run in this course.
  const games = (gamesRes.data ?? []) as { id: string; title: string; finished_at: string | null }[];
  const live: LiveResult[] = [];
  if (games.length) {
    const ids = games.map((g) => g.id);
    const [{ data: players }, { data: qs }] = await Promise.all([
      db.from("live_players").select("game_id, user_id, correct_count, joined_at, kicked").in("game_id", ids),
      db.from("live_questions").select("game_id, idx").in("game_id", ids),
    ]);
    for (const g of games) {
      const byStudent: Record<string, number> = {};
      for (const p of players ?? []) {
        if (p.game_id !== g.id || p.kicked || !userIds.includes(p.user_id as string)) continue;
        byStudent[p.user_id as string] = Number(p.correct_count);
        const at = p.joined_at as string;
        if (!touched.get(p.user_id as string) || touched.get(p.user_id as string)! < at) touched.set(p.user_id as string, at);
      }
      live.push({
        gameId: g.id,
        title: g.title,
        finishedAt: g.finished_at,
        questions: (qs ?? []).filter((q) => q.game_id === g.id).length,
        byStudent,
      });
    }
  }

  // Vivas with their turns (for overrides).
  const vivaRows = (vivasRes.data ?? []) as Record<string, unknown>[];
  const turnsByViva = new Map<string, VivaTurn[]>();
  if (vivaRows.length) {
    const { data: turns } = await db
      .from("viva_turns")
      .select("id, viva_id, seq, question, answer, score, max_score, teacher_score, teacher_note")
      .in("viva_id", vivaRows.map((v) => v.id as string))
      .order("seq");
    for (const t of turns ?? []) {
      const list = turnsByViva.get(t.viva_id as string) ?? [];
      list.push({
        id: t.id as string,
        question: t.question as string,
        answer: (t.answer as string) ?? "",
        score: t.score == null ? null : Number(t.score),
        max: t.max_score == null ? null : Number(t.max_score),
        teacherScore: t.teacher_score == null ? null : Number(t.teacher_score),
        teacherNote: (t.teacher_note as string | null) ?? null,
      });
      turnsByViva.set(t.viva_id as string, list);
    }
  }
  const vivas: VivaResult[] = vivaRows.map((v) => ({
    id: v.id as string,
    userId: v.user_id as string,
    createdAt: v.created_at as string,
    score: v.score == null ? null : Number(v.score),
    max: v.max_score == null ? null : Number(v.max_score),
    focus: (v.focus as string | null) ?? null,
    turns: turnsByViva.get(v.id as string) ?? [],
  }));

  const graded: GradedAnswer[] = ((gradedRes.data ?? []) as Record<string, unknown>[]).map((g) => ({
    id: g.id as string,
    userId: g.user_id as string,
    source: (g.source as "photo" | "mock") ?? "photo",
    question: g.question as string,
    answer: (g.answer_transcript as string) ?? "",
    awarded: Number(g.awarded_marks),
    max: Number(g.max_marks),
    summary: (g.summary as string) ?? "",
    teacherMarks: g.teacher_marks == null ? null : Number(g.teacher_marks),
    teacherNote: (g.teacher_note as string | null) ?? null,
    createdAt: g.created_at as string,
  }));

  // Last activity in this course: mastery changes, quiz, viva, graded answers, flashcards.
  const bump = (u: string, at: string | null | undefined) => {
    if (at && (!touched.get(u) || touched.get(u)! < at)) touched.set(u, at);
  };
  for (const v of vivas) bump(v.userId, v.createdAt);
  for (const g of graded) bump(g.userId, g.createdAt);
  if (userIds.length) {
    const quizIds = quizzes.map((q) => q.id);
    const deckIds = decks.map((d) => d.id);
    const [{ data: qa }, { data: fr }] = await Promise.all([
      quizIds.length
        ? db.from("quiz_attempts").select("user_id, taken_at").in("user_id", userIds).in("quiz_id", quizIds).order("taken_at", { ascending: false }).limit(500)
        : none,
      deckIds.length
        ? db.from("flashcard_reviews").select("user_id, reviewed_at").in("user_id", userIds).in("deck_id", deckIds).order("reviewed_at", { ascending: false }).limit(500)
        : none,
    ]);
    for (const r of qa ?? []) bump(r.user_id as string, r.taken_at as string);
    for (const r of fr ?? []) bump(r.user_id as string, r.reviewed_at as string);
  }

  const students: Student[] = (members ?? [])
    .filter((m) => m.user_id !== cls.teacherId)
    .map((m) => {
      const id = m.user_id as string;
      const r = rosterByUser.get(id);
      const p = profiles.get(id);
      const avg = studentAvg.get(id);
      return {
        userId: id,
        name: r?.name ?? (p?.display_name as string | undefined) ?? metaNames.get(id) ?? (p?.username as string | undefined) ?? "Student",
        username: (p?.username as string | null) ?? null,
        rollNo: r?.rollNo ?? null,
        joinedAt: m.created_at as string,
        lastActive: touched.get(id) ?? null,
        mastery: avg?.length ? avg.reduce((a, b) => a + b, 0) / avg.length : null,
      };
    })
    .sort((a, b) => (a.rollNo ?? "~").localeCompare(b.rollNo ?? "~", undefined, { numeric: true }) || a.name.localeCompare(b.name));

  return { cls, students, roster, stations, live, vivas, graded, assignments, completion, quizzes, decks };
}

/** Teacher-adjusted score when there is one. */
export function vivaPercent(v: VivaResult): number | null {
  const scored = v.turns.filter((t) => t.max);
  if (scored.length) {
    const got = scored.reduce((a, t) => a + (t.teacherScore ?? t.score ?? 0), 0);
    const max = scored.reduce((a, t) => a + (t.max ?? 0), 0);
    return max ? got / max : null;
  }
  return v.max ? (v.score ?? 0) / v.max : null;
}

export function gradedPercent(g: GradedAnswer) {
  return g.max ? (g.teacherMarks ?? g.awarded) / g.max : 0;
}
