"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { isISODate } from "@/lib/study/exam-plan";
import { nudgeMastery } from "@/lib/study/mastery";
import type { Availability } from "@/lib/study/hour-plan";

type Result = { error: string | null };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Sets (or clears, with an empty date) a course's exam date. Owner only. */
export async function setExamDate(courseId: string, examDate: string): Promise<Result> {
  const date = examDate.trim();
  if (date && !isISODate(date)) return { error: "Pick a valid date." };

  const supabase = await createClient();
  if (!(await requireUserId(supabase))) return { error: "Sign in again." };

  const { data, error } = await supabase
    .from("courses")
    .update({ exam_date: date || null })
    .eq("id", courseId)
    .select("id");
  if (error) return { error: "Couldn't save the date. Try again." };
  if (!data?.length) return { error: "Only the course owner can set its exam date." };

  revalidatePath("/plan");
  return { error: null };
}

/** Sets (or clears) the exam's start time. Owner only. */
export async function setExamTime(courseId: string, examTime: string): Promise<Result> {
  const time = examTime.trim();
  if (time && !TIME_RE.test(time)) return { error: "Pick a valid time." };

  const supabase = await createClient();
  if (!(await requireUserId(supabase))) return { error: "Sign in again." };

  const { data, error } = await supabase
    .from("courses")
    .update({ exam_time: time || null })
    .eq("id", courseId)
    .select("id");
  if (error) return { error: "Couldn't save the time. Try again." };
  if (!data?.length) return { error: "Only the course owner can set the exam time." };

  revalidatePath("/plan");
  return { error: null };
}

function clampInt(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(Number.isFinite(n) ? n : lo)));
}

/** Saves the student's study hours. */
export async function saveAvailability(a: Availability, timeZone: string): Promise<Result> {
  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return { error: "Sign in again." };

  if (!TIME_RE.test(a.weekdayStart) || !TIME_RE.test(a.weekendStart)) return { error: "Pick valid start times." };
  const blocked = [...new Set(a.blockedDates.filter(isISODate))].sort().slice(-60);
  let tz = "Asia/Kolkata";
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    tz = timeZone.slice(0, 64);
  } catch {
    // keep the default
  }

  const { error } = await supabase.from("study_availability").upsert(
    {
      user_id: userId,
      weekday_minutes: clampInt(a.weekdayMinutes, 0, 960),
      weekend_minutes: clampInt(a.weekendMinutes, 0, 960),
      weekday_start: a.weekdayStart,
      weekend_start: a.weekendStart,
      session_minutes: clampInt(a.sessionMinutes, 15, 120),
      break_minutes: clampInt(a.breakMinutes, 0, 60),
      blocked_dates: blocked,
      time_zone: tz,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) return { error: "Couldn't save your hours. Try again." };

  revalidatePath("/plan");
  return { error: null };
}

const ACCURACY = { good: 0.85, ok: 0.6, hard: 0.25 } as const;

/**
 * Logs a finished (or skipped) session. "How did it go?" nudges the topic's
 * mastery, which is what rebalances the plan: strong topics drop out, weak
 * ones get extra slots, skipped ones roll forward.
 */
export async function logSession(input: {
  courseId: string;
  conceptId: string | null;
  label: string;
  day: string;
  minutes: number;
  outcome: "good" | "ok" | "hard" | "skipped";
}): Promise<Result> {
  if (!isISODate(input.day)) return { error: "Bad date." };
  if (!["good", "ok", "hard", "skipped"].includes(input.outcome)) return { error: "Bad outcome." };

  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return { error: "Sign in again." };

  let before: number | null = null;
  let after: number | null = null;
  if (input.conceptId) {
    const { data: row } = await supabase
      .from("mastery_scores")
      .select("score")
      .eq("user_id", userId)
      .eq("concept_id", input.conceptId)
      .maybeSingle();
    before = row ? Number(row.score) : 0.5;
    if (input.outcome !== "skipped") {
      await nudgeMastery(supabase, userId, [input.conceptId], ACCURACY[input.outcome]);
      const { data: next } = await supabase
        .from("mastery_scores")
        .select("score")
        .eq("user_id", userId)
        .eq("concept_id", input.conceptId)
        .maybeSingle();
      after = next ? Number(next.score) : before;
    } else {
      after = before;
    }
  }

  const { error } = await supabase.from("plan_sessions").insert({
    user_id: userId,
    course_id: input.courseId,
    concept_id: input.conceptId,
    label: input.label.slice(0, 120),
    day: input.day,
    minutes: input.outcome === "skipped" ? 0 : clampInt(input.minutes, 0, 600),
    outcome: input.outcome,
    mastery_before: before,
    mastery_after: after,
  });
  if (error) return { error: "Couldn't save that. Try again." };

  revalidatePath("/plan");
  return { error: null };
}

/** Marks entered after the exam: feeds the examiner profile and next forecast. */
export async function saveExamResult(input: {
  courseId: string;
  examDate: string;
  marks: number | null;
  outOf: number | null;
  felt: "easy" | "ok" | "hard" | null;
  notes: string;
}): Promise<Result> {
  if (!isISODate(input.examDate)) return { error: "Bad date." };
  if (input.marks != null && input.outOf != null && input.marks > input.outOf) return { error: "Marks can't be more than the total." };

  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return { error: "Sign in again." };

  const { error } = await supabase.from("exam_results").upsert(
    {
      user_id: userId,
      course_id: input.courseId,
      exam_date: input.examDate,
      marks: input.marks,
      out_of: input.outOf,
      felt: input.felt,
      notes: input.notes.slice(0, 1000) || null,
    },
    { onConflict: "user_id,course_id,exam_date" },
  );
  if (error) return { error: "Couldn't save your marks. Try again." };

  revalidatePath("/plan");
  return { error: null };
}

/** Returns the private calendar-feed token, creating the hours row if needed. */
export async function getCalendarToken(timeZone: string): Promise<{ token: string | null; error: string | null }> {
  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return { token: null, error: "Sign in again." };

  let tz = "Asia/Kolkata";
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    tz = timeZone.slice(0, 64);
  } catch {
    // keep the default
  }
  await supabase.from("study_availability").upsert({ user_id: userId, time_zone: tz }, { onConflict: "user_id", ignoreDuplicates: true });
  const { data } = await supabase.from("study_availability").select("calendar_token").eq("user_id", userId).maybeSingle();
  if (!data?.calendar_token) return { token: null, error: "Couldn't make the link. Try again." };
  return { token: data.calendar_token as string, error: null };
}
