"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTeacherClass } from "@/lib/class/load";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

async function currentUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}

/** Owner of the class course, or an error result. */
async function requireClass(courseId: string) {
  const { supabase, user } = await currentUser();
  if (!user) return { error: "Sign in again." } as const;
  const cls = await getTeacherClass(supabase, user.id, courseId);
  if (!cls) return { error: "Only the class teacher can do that." } as const;
  return { cls, user } as const;
}

/** The "I teach" switch in Settings. */
export async function setTeacherRole(isTeacher: boolean): Promise<ActionResult> {
  const { supabase, user } = await currentUser();
  if (!user) return { ok: false, error: "Sign in again." };
  const { error } = await supabase.auth.updateUser({ data: { role: isTeacher ? "teacher" : "student" } });
  if (error) return { ok: false, error: error.message };
  // No revalidatePath: see lib/actions/social.ts.
  return { ok: true };
}

/** Turns a course the teacher owns into a class with a join code. */
export async function enableClass(courseId: string): Promise<ActionResult> {
  const { supabase, user } = await currentUser();
  if (!user) return { ok: false, error: "Sign in again." };
  if ((user.user_metadata as Record<string, unknown> | undefined)?.role !== "teacher") {
    return { ok: false, error: "Turn on “I teach” in Settings first." };
  }
  const { data: course } = await supabase.from("courses").select("id, user_id").eq("id", courseId).maybeSingle();
  if (!course || course.user_id !== user.id) return { ok: false, error: "Only the course owner can make it a class." };

  const db = createAdminClient();
  const { data: existing } = await db.from("classes").select("course_id").eq("course_id", courseId).maybeSingle();
  if (!existing) {
    let lastError = "";
    for (let i = 0; i < 5; i++) {
      const { error } = await db.from("classes").insert({ course_id: courseId, teacher_id: user.id, join_code: newCode() });
      if (!error) {
        lastError = "";
        break;
      }
      lastError = error.message;
      if (error.code !== "23505") break;
    }
    if (lastError) return { ok: false, error: "Couldn't make the class. Try again." };
  }
  revalidatePath(`/course/${courseId}`);
  redirect(`/class/${courseId}`);
}

export async function rotateJoinCode(courseId: string): Promise<ActionResult> {
  const r = await requireClass(courseId);
  if ("error" in r) return { ok: false, error: r.error! };
  const db = createAdminClient();
  for (let i = 0; i < 5; i++) {
    const { error } = await db.from("classes").update({ join_code: newCode() }).eq("course_id", courseId);
    if (!error) {
      revalidatePath(`/class/${courseId}`);
      return { ok: true, message: "New code made. The old link no longer works." };
    }
    if (error.code !== "23505") break;
  }
  return { ok: false, error: "Couldn't make a new code. Try again." };
}

/**
 * Saves the class list from pasted lines ("Name, Roll no" or "Roll no<TAB>Name").
 * Names already claimed by a student are kept; unclaimed names not in the new
 * list are dropped.
 */
export async function saveRoster(courseId: string, text: string, required: boolean): Promise<ActionResult> {
  const r = await requireClass(courseId);
  if ("error" in r) return { ok: false, error: r.error! };

  const seen = new Set<string>();
  const entries: { name: string; roll_no: string | null }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\t|,|;/).map((p) => p.trim()).filter(Boolean);
    let name = parts[0] ?? "";
    let roll: string | null = parts[1] ?? null;
    // "21CS045, Priya" → roll first.
    if (parts.length > 1 && /\d/.test(parts[0]) && !/\d/.test(parts[1])) {
      name = parts[1];
      roll = parts[0];
    }
    name = name.replace(/\s+/g, " ").slice(0, 60);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    entries.push({ name, roll_no: roll ? roll.slice(0, 30) : null });
  }
  if (entries.length > 500) return { ok: false, error: "A class list can have up to 500 names." };
  if (required && !entries.length) return { ok: false, error: "Add the class list before making it required." };

  const db = createAdminClient();
  const { data: current } = await db.from("class_roster").select("id, name, user_id").eq("course_id", courseId);
  const byName = new Map((current ?? []).map((c) => [(c.name as string).toLowerCase(), c]));
  const drop = (current ?? []).filter((c) => !c.user_id && !seen.has((c.name as string).toLowerCase())).map((c) => c.id as string);
  if (drop.length) await db.from("class_roster").delete().in("id", drop);
  for (const e of entries) {
    const hit = byName.get(e.name.toLowerCase());
    if (hit) await db.from("class_roster").update({ roll_no: e.roll_no, name: e.name }).eq("id", hit.id as string);
  }
  const fresh = entries.filter((e) => !byName.has(e.name.toLowerCase())).map((e) => ({ ...e, course_id: courseId }));
  if (fresh.length) {
    const { error } = await db.from("class_roster").insert(fresh);
    if (error) return { ok: false, error: "Couldn't save the class list." };
  }
  await db.from("classes").update({ roster_required: required }).eq("course_id", courseId);
  revalidatePath(`/class/${courseId}`);
  return { ok: true, message: `${entries.length} ${entries.length === 1 ? "name" : "names"} saved.` };
}

export async function removeStudent(courseId: string, userId: string): Promise<ActionResult> {
  const r = await requireClass(courseId);
  if ("error" in r) return { ok: false, error: r.error! };
  const db = createAdminClient();
  await db.from("course_members").delete().eq("course_id", courseId).eq("user_id", userId);
  await db.from("class_roster").update({ user_id: null }).eq("course_id", courseId).eq("user_id", userId);
  revalidatePath(`/class/${courseId}`);
  return { ok: true };
}

export async function createAssignment(courseId: string, form: FormData): Promise<ActionResult> {
  const r = await requireClass(courseId);
  if ("error" in r) return { ok: false, error: r.error! };

  const kind = String(form.get("kind") ?? "");
  if (!["quiz", "viva", "flashcards"].includes(kind)) return { ok: false, error: "Pick what to assign." };
  const artifactId = String(form.get("artifactId") ?? "") || null;
  const focus = String(form.get("focus") ?? "").trim().slice(0, 200) || null;
  const minCards = Math.max(1, Math.min(200, Number(form.get("minCards") ?? 10) || 10));
  const dueRaw = String(form.get("due") ?? "");
  // Date inputs are local (IST) days; due at the end of that day.
  const dueAt = dueRaw ? new Date(`${dueRaw}T23:59:00+05:30`).toISOString() : null;
  if (kind === "viva" && artifactId) return { ok: false, error: "A viva doesn't use a quiz." };
  if (kind === "quiz" && !artifactId) return { ok: false, error: "Pick the quiz to assign." };

  const db = createAdminClient();
  if (artifactId) {
    const { data: art } = await db.from("study_artifacts").select("id, course_id, kind, title").eq("id", artifactId).maybeSingle();
    if (!art || art.course_id !== courseId) return { ok: false, error: "That quiz or deck isn't in this class." };
    if (art.kind !== (kind === "quiz" ? "quiz" : "flashcard_deck")) return { ok: false, error: "Pick a matching quiz or deck." };
  }
  let title = String(form.get("title") ?? "").trim().slice(0, 120);
  if (!title) {
    title = kind === "viva" ? `Viva${focus ? `: ${focus}` : ""}` : kind === "flashcards" ? `Review ${minCards} flashcards` : "Quiz";
    if (artifactId) {
      const { data: art } = await db.from("study_artifacts").select("title").eq("id", artifactId).maybeSingle();
      if (art?.title) title = String(art.title).slice(0, 120);
    }
  }
  const { error } = await db.from("class_assignments").insert({
    course_id: courseId,
    teacher_id: r.user.id,
    kind,
    title,
    artifact_id: artifactId,
    focus,
    min_cards: minCards,
    due_at: dueAt,
  });
  if (error) return { ok: false, error: "Couldn't save the assignment." };
  revalidatePath(`/class/${courseId}`);
  revalidatePath(`/course/${courseId}`);
  return { ok: true, message: "Assigned." };
}

export async function deleteAssignment(courseId: string, id: string): Promise<ActionResult> {
  const r = await requireClass(courseId);
  if ("error" in r) return { ok: false, error: r.error! };
  await createAdminClient().from("class_assignments").delete().eq("id", id).eq("course_id", courseId);
  revalidatePath(`/class/${courseId}`);
  revalidatePath(`/course/${courseId}`);
  return { ok: true };
}

/** Teacher re-scores one Viva turn. Stored as the gold label for the examiner model. */
export async function overrideVivaTurn(courseId: string, turnId: string, score: number | null, note: string): Promise<ActionResult> {
  const r = await requireClass(courseId);
  if ("error" in r) return { ok: false, error: r.error! };
  const db = createAdminClient();
  const { data: turn } = await db
    .from("viva_turns")
    .select("id, max_score, viva_sessions!inner(course_id, user_id)")
    .eq("id", turnId)
    .maybeSingle<{ id: string; max_score: number | null; viva_sessions: { course_id: string; user_id: string } }>();
  if (!turn || turn.viva_sessions.course_id !== courseId) return { ok: false, error: "That answer isn't in this class." };
  if (!(await isMember(db, courseId, turn.viva_sessions.user_id))) return { ok: false, error: "That student has left the class." };
  const max = Number(turn.max_score ?? 0);
  if (score != null && (!Number.isFinite(score) || score < 0 || (max && score > max))) {
    return { ok: false, error: `Give a score from 0 to ${max || "the question's marks"}.` };
  }
  const { error } = await db
    .from("viva_turns")
    .update({
      teacher_score: score,
      teacher_id: score == null ? null : r.user.id,
      teacher_note: note.trim().slice(0, 500) || null,
      teacher_at: score == null ? null : new Date().toISOString(),
    })
    .eq("id", turnId);
  if (error) return { ok: false, error: "Couldn't save the score." };
  revalidatePath(`/class/${courseId}`);
  return { ok: true };
}

/** Teacher re-marks a graded answer (photo or mock paper). */
export async function overrideGrade(courseId: string, attemptId: string, marks: number | null, note: string): Promise<ActionResult> {
  const r = await requireClass(courseId);
  if ("error" in r) return { ok: false, error: r.error! };
  const db = createAdminClient();
  const { data: row } = await db.from("grading_attempts").select("id, course_id, user_id, max_marks").eq("id", attemptId).maybeSingle();
  if (!row || row.course_id !== courseId) return { ok: false, error: "That answer isn't in this class." };
  if (!(await isMember(db, courseId, row.user_id as string))) return { ok: false, error: "That student has left the class." };
  const max = Number(row.max_marks);
  if (marks != null && (!Number.isFinite(marks) || marks < 0 || marks > max)) return { ok: false, error: `Give marks from 0 to ${max}.` };
  const { error } = await db
    .from("grading_attempts")
    .update({
      teacher_marks: marks,
      teacher_id: marks == null ? null : r.user.id,
      teacher_note: note.trim().slice(0, 500) || null,
      teacher_at: marks == null ? null : new Date().toISOString(),
    })
    .eq("id", attemptId);
  if (error) return { ok: false, error: "Couldn't save the marks." };
  revalidatePath(`/class/${courseId}`);
  return { ok: true };
}

async function isMember(db: ReturnType<typeof createAdminClient>, courseId: string, userId: string) {
  const { data } = await db.from("course_members").select("id").eq("course_id", courseId).eq("user_id", userId).maybeSingle();
  return !!data;
}

export type JoinClassState = { error: string | null };

/** Student joins with a class code (and their class-list name if required). */
export async function joinClass(_prev: JoinClassState, form: FormData): Promise<JoinClassState> {
  const code = String(form.get("code") ?? "").trim().toUpperCase();
  const rosterId = String(form.get("rosterId") ?? "") || null;
  if (!/^[A-Z2-9]{6}$/.test(code)) return { error: "Class codes are 6 letters and numbers." };
  const { supabase, user } = await currentUser();
  if (!user) redirect(`/login?redirectTo=/c/${code}`);
  const { data, error } = await supabase.rpc("join_class", { p_code: code, p_roster_id: rosterId });
  if (error) return { error: error.message };
  redirect(`/course/${data as string}?joined=1`);
}
