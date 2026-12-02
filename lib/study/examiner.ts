import type { SupabaseClient } from "@supabase/supabase-js";
import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { z } from "zod";
import { withRetry } from "@/lib/ai/retry";
import type { Station } from "./line-map";

/**
 * Professor model: what this course's examiner does, learned from the
 * course's own past papers (and mark schemes, when a paper carries one).
 * Repeated units, how questions are worded, how marks are split, and what
 * loses marks. Feeds the forecast weighting, mock papers and grading.
 *
 * Competitors predict from your notes; this predicts from the examiner.
 */

const MODEL = groq("openai/gpt-oss-120b");
// Groq free tier caps a request at 8k tokens: ~36 x 420 chars keeps the prompt near 4.5k.
const MAX_CHUNKS = 36;
const CHUNK_CHARS = 420;

export interface ExaminerTopic {
  stationId: string;
  name: string;
  /** Papers (of paperCount) this topic was examined in. */
  papers: number;
  typicalMarks: number | null;
  note: string;
}

export interface ExaminerProfile {
  paperCount: number;
  summary: string;
  paperFormat: string;
  typicalMarks: number[];
  phrasing: string;
  topics: ExaminerTopic[];
  styles: Array<{ style: string; share: number; example: string }>;
  repeats: Array<{ question: string; times: number; stationId: string | null }>;
  markingHabits: string[];
}

export interface ExaminerState {
  profile: ExaminerProfile | null;
  builtAt: string | null;
  /** Past papers in the course now. */
  paperCount: number;
  /** A paper was added or removed since the profile was built. */
  stale: boolean;
}

const schema = z.object({
  summary: z.string().max(320).describe("Two plain sentences on how this examiner sets papers."),
  paperFormat: z
    .string()
    .max(220)
    .describe("The paper's shape, e.g. 'Part A: 10 x 2 marks, all compulsory. Part B: 5 x 13 marks, either/or.' Empty if unclear."),
  typicalMarks: z.array(z.number().int().min(1).max(30)).max(5).describe("Distinct marks per question used, e.g. [2, 13, 15]."),
  phrasing: z.string().max(220).describe("How questions are worded: command words, length, use of diagrams or numericals."),
  topics: z
    .array(
      z.object({
        topicIndex: z.number().int().min(0).describe("Index from the topic list."),
        papers: z.number().int().min(0).describe("In how many of the papers this topic was asked."),
        typicalMarks: z.number().int().min(0).max(30).describe("Marks a question on it usually carries; 0 if unclear."),
        note: z.string().max(140).describe("What exactly gets asked on it, e.g. 'Always the derivation, never definitions'."),
      }),
    )
    .max(12),
  styles: z
    .array(
      z.object({
        style: z.string().max(40).describe("e.g. 'Define', 'Explain with diagram', 'Derive', 'Numerical', 'Compare', 'Short note'."),
        share: z.number().min(0).max(1).describe("Rough share of questions in this style."),
        example: z.string().max(200).describe("One real question from the papers in this style."),
      }),
    )
    .max(6),
  repeats: z
    .array(
      z.object({
        question: z.string().max(220).describe("A question asked more than once, close to its wording."),
        times: z.number().int().min(2),
        topicIndex: z.number().int().min(-1).describe("Topic index, or -1 if none fits."),
      }),
    )
    .max(8),
  markingHabits: z
    .array(z.string().max(160))
    .max(6)
    .describe("What earns or loses marks with this examiner, from mark schemes or clear patterns: diagrams, units, steps, examples."),
});

interface ChunkRow {
  document_id: string;
  content: string;
  chunk_index: number;
}

export async function examPaperIds(supabase: SupabaseClient, courseId: string): Promise<Array<{ id: string; title: string }>> {
  const { data } = await supabase
    .from("documents")
    .select("id, title")
    .eq("course_id", courseId)
    .eq("status", "ready")
    .eq("is_exam_paper", true)
    .order("created_at", { ascending: true });
  return (data ?? []) as Array<{ id: string; title: string }>;
}

export async function loadExaminer(supabase: SupabaseClient, courseId: string): Promise<ExaminerState> {
  const [{ data: row }, papers] = await Promise.all([
    supabase.from("examiner_profiles").select("profile, paper_ids, built_at").eq("course_id", courseId).maybeSingle(),
    examPaperIds(supabase, courseId),
  ]);
  const built = new Set(((row?.paper_ids as string[] | null) ?? []).map(String));
  const stale = papers.length !== built.size || papers.some((p) => !built.has(p.id));
  return {
    profile: (row?.profile as ExaminerProfile | undefined) ?? null,
    builtAt: (row?.built_at as string | undefined) ?? null,
    paperCount: papers.length,
    stale: papers.length > 0 && stale,
  };
}

/** Reads every past paper in the course and writes the examiner profile. One AI call. */
export async function buildExaminerProfile(
  supabase: SupabaseClient,
  courseId: string,
  userId: string,
  stations: Station[],
): Promise<ExaminerProfile> {
  const [{ data: course }, papers] = await Promise.all([
    supabase.from("courses").select("name").eq("id", courseId).maybeSingle(),
    examPaperIds(supabase, courseId),
  ]);
  if (!papers.length) throw new Error("Add a past exam paper to this course first.");

  // Even share of the budget per paper, spread across each paper.
  const perPaper = Math.max(4, Math.floor(MAX_CHUNKS / papers.length));
  const samples = await Promise.all(
    papers.map(async (p) => {
      const { count } = await supabase.from("document_chunks").select("id", { count: "exact", head: true }).eq("document_id", p.id);
      const total = count ?? 0;
      if (!total) return [] as ChunkRow[];
      const picks =
        total <= perPaper
          ? Array.from({ length: total }, (_, i) => i)
          : Array.from({ length: perPaper }, (_, i) => Math.floor((i + 0.5) * (total / perPaper)));
      const { data } = await supabase
        .from("document_chunks")
        .select("document_id, content, chunk_index")
        .eq("document_id", p.id)
        .in("chunk_index", picks)
        .order("chunk_index", { ascending: true });
      return (data ?? []) as ChunkRow[];
    }),
  );

  // What the student said after their own exam: the freshest examiner signal.
  const { data: results } = await supabase
    .from("exam_results")
    .select("exam_date, marks, out_of, felt, notes")
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .order("exam_date", { ascending: false })
    .limit(3);

  const paperText = papers
    .map((p, i) => {
      const body = samples[i].map((c) => c.content.slice(0, CHUNK_CHARS)).join("\n");
      return `=== Paper ${i + 1}: ${p.title} ===\n${body || "(no text extracted)"}`;
    })
    .join("\n\n");
  const topicList = stations.map((s, i) => `${i}. ${s.name}`).join("\n");
  const afterExam = (results ?? [])
    .filter((r) => r.notes || r.marks != null)
    .map((r) => `- ${r.exam_date}: ${r.marks ?? "?"}/${r.out_of ?? "?"}, felt ${r.felt ?? "?"}. ${r.notes ?? ""}`)
    .join("\n");

  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema,
        system:
          "You study one university examiner's past papers to learn how they set and mark exams (Indian university format: Part A/B/C, either/or choices, marks in brackets). Only state patterns the papers actually show. Count papers carefully: a topic's 'papers' can't exceed the number of papers. If a paper includes an answer key or mark scheme, use it for marking habits; otherwise only list habits the question wording makes clear. Plain words, no LaTeX.",
        prompt: `Course: ${course?.name ?? "this course"}\nNumber of papers: ${papers.length}\n\nTopics (use these indexes):\n${topicList || "(no line map yet: leave topics empty)"}\n\n${paperText}${
          afterExam ? `\n\nWhat the student reported after sitting this examiner's exam:\n${afterExam}` : ""
        }`,
      }),
    { label: `Examiner profile (${course?.name ?? courseId})` },
  );

  const station = (i: number) => (i >= 0 && i < stations.length ? stations[i] : null);
  const seen = new Set<string>();
  const profile: ExaminerProfile = {
    paperCount: papers.length,
    summary: object.summary,
    paperFormat: object.paperFormat,
    typicalMarks: [...new Set(object.typicalMarks)].sort((a, b) => a - b),
    phrasing: object.phrasing,
    topics: object.topics
      .map((t) => {
        const s = station(t.topicIndex);
        if (!s || seen.has(s.id)) return null;
        seen.add(s.id);
        return {
          stationId: s.id,
          name: s.name,
          papers: Math.min(papers.length, Math.max(0, t.papers)),
          typicalMarks: t.typicalMarks || null,
          note: t.note,
        };
      })
      .filter((t): t is ExaminerTopic => t != null)
      .sort((a, b) => b.papers - a.papers),
    styles: object.styles,
    repeats: object.repeats.map((r) => ({ question: r.question, times: r.times, stationId: station(r.topicIndex)?.id ?? null })),
    markingHabits: object.markingHabits,
  };

  const { error } = await supabase.from("examiner_profiles").upsert(
    {
      course_id: courseId,
      profile,
      paper_ids: papers.map((p) => p.id),
      built_by: userId,
      built_at: new Date().toISOString(),
    },
    { onConflict: "course_id" },
  );
  if (error) console.error("[examiner] save failed:", error.message);
  return profile;
}

/** A few lines for mock-paper and marking prompts. Empty string without a profile. */
export function examinerBrief(p: ExaminerProfile | null | undefined): string {
  if (!p) return "";
  const lines = [
    `Examiner profile, learned from ${p.paperCount} past ${p.paperCount === 1 ? "paper" : "papers"} of this course:`,
    p.summary,
    p.paperFormat && `Paper format: ${p.paperFormat}`,
    p.phrasing && `Question wording: ${p.phrasing}`,
    p.styles.length && `Question styles: ${p.styles.map((s) => `${s.style} (~${Math.round(s.share * 100)}%)`).join(", ")}`,
    p.markingHabits.length && `Marking habits:\n${p.markingHabits.map((h) => `- ${h}`).join("\n")}`,
  ];
  return lines.filter(Boolean).join("\n");
}
