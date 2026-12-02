import type { SupabaseClient } from "@supabase/supabase-js";
import { loadLineMap } from "./line-map";
import { buildForecast } from "./forecast";
import { loadExaminer } from "./examiner";
import { memoryState } from "@/lib/srs/decay";
import { DEFAULT_AVAILABILITY, type Availability, type LoggedSession } from "./hour-plan";
import type { PlanConcept } from "./exam-plan";

/**
 * Everything the hour plan needs, loaded once for the /plan page and the
 * calendar feed. Works with the student's own client (RLS) or the admin
 * client (feed), so courses are filtered to the student explicitly.
 */

export interface PlanTopic {
  conceptId: string;
  name: string;
  likelihood: number;
  readiness: number | null;
  keyQuestions: string[];
}

export interface PlanCourse {
  id: string;
  name: string;
  isOwner: boolean;
  examDate: string | null;
  examTime: string | null;
  hasMap: boolean;
  concepts: PlanConcept[];
  topics: PlanTopic[];
  dueCards: Array<{ deckId: string; deckTitle: string; dueAt: string }>;
  result: { marks: number | null; outOf: number | null; felt: string | null } | null;
}

export interface PlanData {
  courses: PlanCourse[];
  availability: Availability;
  timeZone: string;
  calendarToken: string | null;
  sessions: Array<LoggedSession & { courseId: string; createdAt: string }>;
}

/** Mastery at or above this drops a topic out of the plan. */
export const MASTERED = 0.85;

export async function loadPlanData(supabase: SupabaseClient, userId: string): Promise<PlanData> {
  const since = new Date(Date.now() - 21 * 86_400_000).toISOString().slice(0, 10);

  const [{ data: memberships }, { data: avail }, { data: logs }, { data: results }] = await Promise.all([
    supabase.from("course_members").select("course_id").eq("user_id", userId),
    supabase.from("study_availability").select("*").eq("user_id", userId).maybeSingle(),
    supabase
      .from("plan_sessions")
      .select("course_id, concept_id, label, day, minutes, outcome, mastery_before, mastery_after, created_at")
      .eq("user_id", userId)
      .gte("day", since)
      .order("created_at", { ascending: true })
      .limit(500),
    supabase.from("exam_results").select("course_id, exam_date, marks, out_of, felt").eq("user_id", userId),
  ]);

  const memberIds = (memberships ?? []).map((m) => m.course_id as string);
  const courseFilter = memberIds.length ? `user_id.eq.${userId},id.in.(${memberIds.join(",")})` : `user_id.eq.${userId}`;

  const [{ data: courses }, { data: cards }] = await Promise.all([
    supabase.from("courses").select("id, name, user_id, exam_date, exam_time").or(courseFilter).order("created_at", { ascending: true }),
    supabase
      .from("flashcards")
      .select("deck_id, due_at, study_artifacts!inner(course_id, title)")
      .eq("user_id", userId)
      .lte("due_at", new Date(Date.now() + 45 * 86_400_000).toISOString())
      .limit(3000),
  ]);
  const list = courses ?? [];
  const { data: docs } = list.length
    ? await supabase
        .from("documents")
        .select("course_id, is_exam_paper")
        .eq("status", "ready")
        .in(
          "course_id",
          list.map((c) => c.id),
        )
    : { data: [] as Array<{ course_id: string; is_exam_paper: boolean }> };

  const sessions = (logs ?? []).map((l) => ({
    courseId: l.course_id as string,
    conceptId: (l.concept_id as string | null) ?? null,
    label: l.label as string,
    day: l.day as string,
    minutes: Number(l.minutes),
    outcome: l.outcome as LoggedSession["outcome"],
    masteryBefore: l.mastery_before == null ? null : Number(l.mastery_before),
    masteryAfter: l.mastery_after == null ? null : Number(l.mastery_after),
    createdAt: l.created_at as string,
  }));

  // Latest outcome per topic in the last week drives the rebalance.
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const latest = new Map<string, (typeof sessions)[number]>();
  for (const s of sessions) if (s.conceptId && s.day >= weekAgo) latest.set(s.conceptId, s);

  const data: PlanCourse[] = await Promise.all(
    list.map(async (c) => {
      // Plan on what the student remembers today: faded topics come back in.
      const now = new Date();
      const stations = (await loadLineMap(supabase, c.id, userId)).map((s) => {
        const mem = memoryState({ mastery: s.mastery, checkedAt: s.checkedAt ?? null }, now);
        return mem.state === "fading" || mem.state === "faded" ? { ...s, mastery: mem.effective } : s;
      });
      const courseDocs = (docs ?? []).filter((d) => d.course_id === c.id);
      const papers = courseDocs.filter((d) => d.is_exam_paper).length;
      const examiner = await loadExaminer(supabase, c.id).catch(() => null);
      const forecast = buildForecast(stations, courseDocs.length - papers, papers, examiner?.profile);
      const examDate = (c.exam_date as string | null) ?? null;
      const result = (results ?? []).find((r) => r.course_id === c.id && r.exam_date === examDate);

      return {
        id: c.id,
        name: c.name,
        isOwner: c.user_id === userId,
        examDate,
        examTime: c.exam_time ? String(c.exam_time).slice(0, 5) : null,
        hasMap: stations.length > 0,
        concepts: forecast.rows
          .filter((r) => (r.readiness ?? 0) < MASTERED)
          .map((r) => {
            const last = latest.get(r.station.id);
            // Hard last time → more slots; went well recently → fewer.
            const nudge = last?.outcome === "hard" ? 1.5 : last?.outcome === "good" ? 0.6 : 1;
            return {
              conceptId: r.station.id,
              name: r.station.name,
              priority: r.urgency * nudge,
              mastery: r.readiness ?? 0.35,
            };
          }),
        topics: forecast.rows.map((r) => ({
          conceptId: r.station.id,
          name: r.station.name,
          likelihood: r.likelihood,
          readiness: r.readiness,
          keyQuestions: r.station.keyQuestions,
        })),
        dueCards: (cards ?? [])
          .map((card) => {
            const a = Array.isArray(card.study_artifacts) ? card.study_artifacts[0] : card.study_artifacts;
            return a?.course_id === c.id
              ? { deckId: card.deck_id as string, deckTitle: (a?.title as string) ?? "Flashcards", dueAt: card.due_at as string }
              : null;
          })
          .filter((x): x is { deckId: string; deckTitle: string; dueAt: string } => x != null),
        result: result
          ? {
              marks: result.marks == null ? null : Number(result.marks),
              outOf: result.out_of == null ? null : Number(result.out_of),
              felt: (result.felt as string | null) ?? null,
            }
          : null,
      };
    }),
  );

  const availability: Availability = avail
    ? {
        weekdayMinutes: avail.weekday_minutes,
        weekendMinutes: avail.weekend_minutes,
        weekdayStart: String(avail.weekday_start).slice(0, 5),
        weekendStart: String(avail.weekend_start).slice(0, 5),
        sessionMinutes: avail.session_minutes,
        breakMinutes: avail.break_minutes,
        blockedDates: (avail.blocked_dates as string[] | null) ?? [],
      }
    : DEFAULT_AVAILABILITY;

  return {
    courses: data,
    availability,
    timeZone: (avail?.time_zone as string | undefined) ?? "Asia/Kolkata",
    calendarToken: (avail?.calendar_token as string | undefined) ?? null,
    sessions,
  };
}

/**
 * Topics the student skipped in the last week and hasn't done since: these
 * roll forward to the front of today.
 */
export function carriedConceptIds(sessions: PlanData["sessions"]): Array<{ courseId: string; conceptId: string; label: string }> {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const latest = new Map<string, PlanData["sessions"][number]>();
  for (const s of sessions) if (s.conceptId && s.day >= weekAgo) latest.set(s.conceptId, s);
  return [...latest.values()]
    .filter((s) => s.outcome === "skipped")
    .map((s) => ({ courseId: s.courseId, conceptId: s.conceptId!, label: s.label }));
}
