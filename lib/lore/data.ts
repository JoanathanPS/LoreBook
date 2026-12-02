import type { SupabaseClient } from "@supabase/supabase-js";
import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { z } from "zod";
import { withRetry } from "@/lib/ai/retry";
import type { CourseTemplate } from "@/lib/syllabus/types";
import { displayNames, groupMemberIds, type LoreGroup } from "./groups";

/** All reads here use the service-role client, after the caller's group was checked. */

// ------------------------------------------------------------------ shares

export interface LoreShare {
  id: string;
  title: string;
  kind: "past_paper" | "notes";
  documentId: string;
  by: string | null;
  mine: boolean;
  votes: number;
  voted: boolean;
  createdAt: string;
}

export async function loadShares(admin: SupabaseClient, group: LoreGroup, userId: string): Promise<LoreShare[]> {
  const { data: rows } = await admin
    .from("lore_shares")
    .select("id, title, kind, document_id, user_id, created_at")
    .eq("code", group.code)
    .eq("college_key", group.collegeKey)
    .order("created_at", { ascending: false })
    .limit(60);
  const shares = rows ?? [];
  if (!shares.length) return [];
  const ids = shares.map((s) => s.id as string);
  const [{ data: votes }, names] = await Promise.all([
    admin.from("lore_votes").select("share_id, user_id").in("share_id", ids),
    displayNames(admin, shares.map((s) => s.user_id as string)),
  ]);
  const count = new Map<string, number>();
  const mineVoted = new Set<string>();
  for (const v of votes ?? []) {
    count.set(v.share_id as string, (count.get(v.share_id as string) ?? 0) + 1);
    if (v.user_id === userId) mineVoted.add(v.share_id as string);
  }
  return shares
    .map((s) => ({
      id: s.id as string,
      title: s.title as string,
      kind: s.kind as LoreShare["kind"],
      documentId: s.document_id as string,
      by: names.get(s.user_id as string) ?? null,
      mine: s.user_id === userId,
      votes: count.get(s.id as string) ?? 0,
      voted: mineVoted.has(s.id as string),
      createdAt: s.created_at as string,
    }))
    .sort((a, b) => b.votes - a.votes || b.createdAt.localeCompare(a.createdAt));
}

// ------------------------------------------------------------------ doubts

export interface LoreReply {
  id: string;
  kind: "verify" | "correct" | "answer";
  body: string | null;
  by: string | null;
  mine: boolean;
  createdAt: string;
}

export interface LoreDoubt {
  id: string;
  question: string;
  aiAnswer: string | null;
  status: "open" | "verified" | "corrected";
  mine: boolean;
  createdAt: string;
  replies: LoreReply[];
}

export async function loadDoubts(admin: SupabaseClient, group: LoreGroup, userId: string): Promise<LoreDoubt[]> {
  const { data: rows } = await admin
    .from("lore_doubts")
    .select("id, user_id, question, ai_answer, status, created_at")
    .eq("code", group.code)
    .eq("college_key", group.collegeKey)
    .order("created_at", { ascending: false })
    .limit(30);
  const doubts = rows ?? [];
  if (!doubts.length) return [];
  const { data: replies } = await admin
    .from("lore_doubt_replies")
    .select("id, doubt_id, user_id, kind, body, created_at")
    .in("doubt_id", doubts.map((d) => d.id as string))
    .order("created_at", { ascending: true });
  const names = await displayNames(admin, (replies ?? []).map((r) => r.user_id as string));
  return doubts.map((d) => ({
    id: d.id as string,
    // Askers stay anonymous: doubts are easier to post that way.
    question: d.question as string,
    aiAnswer: (d.ai_answer as string | null) ?? null,
    status: d.status as LoreDoubt["status"],
    mine: d.user_id === userId,
    createdAt: d.created_at as string,
    replies: (replies ?? [])
      .filter((r) => r.doubt_id === d.id)
      .map((r) => ({
        id: r.id as string,
        kind: r.kind as LoreReply["kind"],
        body: (r.body as string | null) ?? null,
        by: names.get(r.user_id as string) ?? null,
        mine: r.user_id === userId,
        createdAt: r.created_at as string,
      })),
  }));
}

// ------------------------------------------------------------------- pulse

/** A topic shows only when at least this many different classmates asked about it. */
export const PULSE_MIN_ASKERS = 5;

export interface PulseTopic {
  topic: string;
  unit: string;
  askers: number;
}

const STOP = new Set(
  "a an and are as at be by for from how in is it of on or the to what when where which who why with explain define difference between give write about using use its this that their".split(
    " ",
  ),
);
const tokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ies|es|s)$/, "") : w));

/**
 * What the batch asked about this week, matched to syllabus topics by word
 * overlap. Only counts (distinct askers per topic) leave this function, never
 * question text, and only topics with PULSE_MIN_ASKERS or more. Students
 * with a private profile are left out entirely.
 */
export async function loadPulse(admin: SupabaseClient, group: LoreGroup, template: CourseTemplate): Promise<PulseTopic[]> {
  const { userIds, courseIds, privateIds } = await groupMemberIds(admin, group);
  const counted = userIds.filter((u) => !privateIds.has(u));
  if (counted.length < PULSE_MIN_ASKERS || !courseIds.length) return [];

  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const { data: msgs } = await admin
    .from("chat_messages")
    .select("user_id, content")
    .eq("role", "user")
    .in("course_id", courseIds)
    .in("user_id", counted)
    .gte("created_at", since)
    .limit(3000);

  const topics = template.units.flatMap((u) =>
    u.topics.map((t) => ({ topic: t, unit: `Unit ${u.no}: ${u.title}`, words: [...new Set(tokens(t))] })),
  );
  const askers = new Map<number, Set<string>>();
  for (const m of msgs ?? []) {
    const q = new Set(tokens(String(m.content ?? "")));
    if (!q.size) continue;
    let best = -1;
    let bestScore = 0;
    topics.forEach((t, i) => {
      if (!t.words.length) return;
      const hit = t.words.filter((w) => q.has(w)).length;
      const score = hit / t.words.length;
      if (hit >= 1 && score >= 0.6 && score > bestScore) {
        best = i;
        bestScore = score;
      }
    });
    if (best < 0) continue;
    const set = askers.get(best) ?? new Set<string>();
    set.add(m.user_id as string);
    askers.set(best, set);
  }
  return [...askers.entries()]
    .map(([i, set]) => ({ topic: topics[i].topic, unit: topics[i].unit, askers: set.size }))
    .filter((t) => t.askers >= PULSE_MIN_ASKERS)
    .sort((a, b) => b.askers - a.askers)
    .slice(0, 6);
}

// ------------------------------------------------------------------- drops

export interface LoreDrop {
  id: string;
  topic: string;
  question: string;
  options: string[];
  /** Present only once the student has answered. */
  answerIndex: number | null;
  explanation: string | null;
  myChoice: number | null;
}

/** "Today" in India, where the students are. */
export function istDay(d = new Date()): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const dropSchema = z.object({
  question: z.string(),
  options: z.array(z.string()),
  answerIndex: z.number().int(),
  explanation: z.string(),
});

/**
 * Today's drop for a course code: one multiple-choice question on a topic
 * picked from the syllabus by date, written once and shared by every
 * college on that code.
 */
export async function getTodayDrop(admin: SupabaseClient, template: CourseTemplate, userId: string): Promise<LoreDrop | null> {
  const day = istDay();
  let { data: drop } = await admin.from("lore_drops").select("*").eq("code", template.code).eq("day", day).maybeSingle();

  if (!drop) {
    const all = template.units.flatMap((u) => u.topics.map((t) => ({ unit: u.title, topic: t })));
    if (!all.length) return null;
    const pick = all[hashString(`${template.code}:${day}`) % all.length];
    try {
      const { object } = await withRetry(
        () =>
          generateObject({
            model: groq("openai/gpt-oss-120b"),
            schema: dropSchema,
            providerOptions: { groq: { reasoningEffort: "low" } },
            system:
              "You write one quick multiple-choice question for university students: 4 options, exactly one correct, answerable in 5 seconds, exam-relevant. answerIndex is 0-3. explanation is one or two sentences. Plain text, no LaTeX.",
            prompt: `Course: ${template.code} ${template.title}\nUnit: ${pick.unit}\nTopic: ${pick.topic}`,
          }),
        { label: `Lore drop (${template.code})` },
      );
      if (object.options.length !== 4 || object.answerIndex < 0 || object.answerIndex > 3) return null;
      const { data: inserted } = await admin
        .from("lore_drops")
        .upsert(
          {
            code: template.code,
            day,
            topic: pick.topic,
            question: object.question.slice(0, 400),
            options: object.options.map((o) => o.slice(0, 200)),
            answer_index: object.answerIndex,
            explanation: object.explanation.slice(0, 500),
          },
          { onConflict: "code,day", ignoreDuplicates: true },
        )
        .select("*")
        .maybeSingle();
      drop = inserted;
      // Lost a race with another request: read the winner.
      if (!drop) ({ data: drop } = await admin.from("lore_drops").select("*").eq("code", template.code).eq("day", day).maybeSingle());
    } catch (err) {
      console.error("[lore] drop generation failed:", err);
      return null;
    }
  }
  if (!drop) return null;

  const { data: mine } = await admin
    .from("lore_drop_answers")
    .select("choice")
    .eq("drop_id", drop.id)
    .eq("user_id", userId)
    .maybeSingle();
  const answered = mine != null;
  return {
    id: drop.id as string,
    topic: drop.topic as string,
    question: drop.question as string,
    options: drop.options as string[],
    answerIndex: answered ? (drop.answer_index as number) : null,
    explanation: answered ? (drop.explanation as string) : null,
    myChoice: answered ? (mine.choice as number) : null,
  };
}

/** Consecutive days (up to today, or up to yesterday if today isn't done yet) with any drop answered. */
export async function dropStreak(admin: SupabaseClient, userId: string): Promise<number> {
  const { data } = await admin
    .from("lore_drop_answers")
    .select("day")
    .eq("user_id", userId)
    .order("day", { ascending: false })
    .limit(400);
  const days = new Set((data ?? []).map((r) => String(r.day)));
  const cursor = new Date(`${istDay()}T00:00:00Z`);
  if (!days.has(cursor.toISOString().slice(0, 10))) cursor.setUTCDate(cursor.getUTCDate() - 1);
  let streak = 0;
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streak++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}
