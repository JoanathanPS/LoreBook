import type { SupabaseClient } from "@supabase/supabase-js";
import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { z } from "zod";
import { withRetry } from "@/lib/ai/retry";
import { embedQuery } from "@/lib/ai/embeddings";
import { getTemplate } from "@/lib/syllabus/templates";
import type { CourseTemplate } from "@/lib/syllabus/types";

/**
 * The Line map: a course drawn as a transit line. Stations are the main
 * topics in learning order; stops are their subtopics. Each station carries
 * evidence: the pages in the course's own sources where it shows up, found
 * by vector search, plus how often it shows up in past exam papers.
 *
 * Stored in the existing `concepts` table: level 1 = station, level 2 = stop,
 * `underlying_data.kind` marks them so tag-only concepts created during
 * ingestion never appear on the map.
 */

const MODEL = groq("openai/gpt-oss-120b");
const CHUNKS_PER_DOC = 4;
// Groq free tier caps a request at 8k tokens: ~32 x 450 chars keeps the prompt near 4k.
const MAX_CHUNKS = 32;
const CHUNK_CHARS = 450;
const EVIDENCE_PER_STATION = 8;

export interface Evidence {
  documentId: string;
  documentTitle: string;
  pageRef: number | null;
  timestampRef: number | null;
  similarity: number;
  isExamPaper: boolean;
}

export interface Stop {
  id: string;
  name: string;
  brief: string;
  mastery: number | null;
}

export interface Station {
  id: string;
  name: string;
  description: string;
  order: number;
  examWeight: number; // 1–5
  keyQuestions: string[];
  evidence: Evidence[];
  /** Distinct non-exam sources that cover this topic. */
  coverage: number;
  /** Distinct past exam papers that cover this topic. */
  examHits: number;
  mastery: number | null;
  /** Latest time the student's mastery of this station or its stops was set. */
  checkedAt?: string | null;
  stops: Stop[];
}

const mapSchema = z.object({
  stations: z
    .array(
      z.object({
        name: z.string().max(48).describe("Short topic name, 1-4 words, as a student would say it."),
        description: z.string().max(220).describe("One or two plain sentences: what it is and why it matters."),
        examWeight: z.number().int().min(1).max(5).describe("How likely this is examined: 5 = certain, 1 = rarely."),
        subtopics: z
          .array(
            z.object({
              name: z.string().max(48),
              brief: z.string().max(140),
            }),
          )
          .min(1)
          .max(4),
        keyQuestions: z.array(z.string().max(160)).min(1).max(3).describe("Exam-style questions on this topic."),
      }),
    )
    .min(3)
    .max(9)
    .describe("Main topics in the order a student should learn them: prerequisites first."),
});

interface ChunkRow {
  document_id: string;
  content: string;
  page_ref: number | null;
}

/** Spread the sample across every ready, non-exam source instead of the first few. */
async function sampleCourse(supabase: SupabaseClient, courseId: string) {
  const { data: docs } = await supabase
    .from("documents")
    .select("id, title, is_exam_paper")
    .eq("course_id", courseId)
    .eq("status", "ready");
  const all = docs ?? [];
  const teaching = all.filter((d) => !d.is_exam_paper);
  const source = teaching.length ? teaching : all;

  // Few sources get more passages each, so one textbook is read end to end,
  // not just its opening chapter.
  const perDoc = Math.max(CHUNKS_PER_DOC, Math.floor(MAX_CHUNKS / Math.max(1, source.length)));
  const samples = await Promise.all(
    source.map(async (d) => {
      const { count } = await supabase
        .from("document_chunks")
        .select("id", { count: "exact", head: true })
        .eq("document_id", d.id);
      const total = count ?? 0;
      if (!total) return [] as ChunkRow[];
      // Evenly spaced positions across the whole document.
      const picks =
        total <= perDoc
          ? Array.from({ length: total }, (_, i) => i)
          : Array.from({ length: perDoc }, (_, i) => Math.floor((i + 0.5) * (total / perDoc)));
      const { data } = await supabase
        .from("document_chunks")
        .select("document_id, content, page_ref, chunk_index")
        .eq("document_id", d.id)
        .in("chunk_index", picks)
        .order("chunk_index", { ascending: true });
      return (data ?? []) as ChunkRow[];
    }),
  );
  const titles = new Map(all.map((d) => [d.id as string, d.title as string]));
  const examIds = new Set(all.filter((d) => d.is_exam_paper).map((d) => d.id as string));
  return { chunks: samples.flat(), titles, examIds, docCount: source.length };
}

/** Builds (or rebuilds) the course's line map. One AI call plus one embedding per station. */
export async function buildLineMap(supabase: SupabaseClient, courseId: string, userId: string): Promise<void> {
  const { data: course } = await supabase
    .from("courses")
    .select("id, name, template_id")
    .eq("id", courseId)
    .single<{ id: string; name: string; template_id: string | null }>();
  if (!course) throw new Error("Course not found");

  const { chunks, titles, examIds } = await sampleCourse(supabase, courseId);
  const template = course.template_id ? await getTemplate(supabase, course.template_id) : null;
  if (template?.units.length) {
    const stations = await stationsFromSyllabus(template);
    return saveStations(supabase, courseId, userId, stations, examIds);
  }
  if (chunks.length === 0) throw new Error("Add at least one source to this course first, or pick its syllabus.");

  const excerpts = chunks
    .map((c) => `[${titles.get(c.document_id) ?? "source"}${c.page_ref ? `, p. ${c.page_ref}` : ""}]\n${c.content.slice(0, CHUNK_CHARS)}`)
    .join("\n---\n");

  const { object } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema: mapSchema,
        system:
          "You map a university course into its main topics. Use ONLY topics that the excerpts actually teach. If the excerpts cover unrelated subjects, keep the topics that most excerpts are about and skip stray material. Order topics so prerequisites come first. Plain words, no LaTeX in names.",
        prompt: `Course: "${course.name}"\n\nExcerpts from the course's own sources:\n${excerpts}`,
      }),
    { label: `Line map (${course.name})` },
  );
  return saveStations(supabase, courseId, userId, object.stations, examIds);
}

type DraftStation = z.infer<typeof mapSchema>["stations"][number];

/**
 * A syllabus template gives the stations outright: one per unit, its topics
 * as stops, weighted by teaching hours. One small model call adds
 * exam-style questions; if it fails the map is still drawn without them.
 */
async function stationsFromSyllabus(t: CourseTemplate): Promise<DraftStation[]> {
  const hours = t.units.map((u) => u.hours ?? 0);
  const lo = Math.min(...hours);
  const hi = Math.max(...hours);
  const weight = (h: number | null) => (hi > lo && h != null ? Math.round(2 + (3 * (h - lo)) / (hi - lo)) : 3);

  let questions: string[][] = [];
  try {
    const { object } = await withRetry(
      () =>
        generateObject({
          model: MODEL,
          schema: z.object({ units: z.array(z.object({ questions: z.array(z.string().max(160)) })) }),
          system:
            "You write university exam questions in the style of Indian university papers (2-mark definitions and 13-mark explain/derive/compare questions). Plain words, no LaTeX.",
          prompt: `Course: ${t.code} ${t.title}\nFor each unit below, in order, give 2 likely exam questions.\n\n${t.units
            .map((u) => `Unit ${u.no}: ${u.title}: ${u.topics.join("; ").slice(0, 600)}`)
            .join("\n")}`,
        }),
      { label: `Line map questions (${t.code})` },
    );
    questions = object.units.map((u) => u.questions);
  } catch (err) {
    console.warn("[line-map] syllabus questions failed (map drawn without them):", err);
  }

  return t.units.map((u, i) => ({
    name: u.title.slice(0, 48),
    description: `Unit ${u.no}${u.hours ? `, ${u.hours} hours` : ""}: ${u.topics.slice(0, 4).join(", ")}`.slice(0, 220),
    examWeight: weight(u.hours),
    subtopics: u.topics.slice(0, 6).map((topic) => ({ name: topic.slice(0, 48), brief: topic.slice(0, 140) })),
    keyQuestions: (questions[i] ?? []).slice(0, 3),
  }));
}

async function saveStations(
  supabase: SupabaseClient,
  courseId: string,
  userId: string,
  stations: DraftStation[],
  examIds: Set<string>,
): Promise<void> {
  // Evidence: where each station shows up in the sources, by vector search.
  // A syllabus-only course has no sources yet, so evidence stays empty.
  const hasSources = (await supabase.from("documents").select("id", { count: "exact", head: true }).eq("course_id", courseId).eq("status", "ready")).count;
  const evidenceByIndex = await Promise.all(
    stations.map(async (s) => {
      if (!hasSources) return [] as Evidence[];
      try {
        const embedding = await embedQuery(`${s.name}: ${s.description}`);
        const { data } = await supabase.rpc("match_document_chunks", {
          query_embedding: embedding,
          match_course_id: courseId,
          match_count: EVIDENCE_PER_STATION,
        });
        const seen = new Set<string>();
        const out: Evidence[] = [];
        for (const m of (data ?? []) as Array<{
          document_id: string;
          document_title: string;
          page_ref: number | null;
          timestamp_ref: number | null;
          similarity: number;
        }>) {
          const key = `${m.document_id}:${m.page_ref ?? m.timestamp_ref ?? ""}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({
            documentId: m.document_id,
            documentTitle: m.document_title,
            pageRef: m.page_ref,
            timestampRef: m.timestamp_ref,
            similarity: Number(m.similarity.toFixed(3)),
            isExamPaper: examIds.has(m.document_id),
          });
        }
        return out;
      } catch (err) {
        console.error("[line-map] evidence lookup failed:", err);
        return [];
      }
    }),
  );

  // Upsert by name keeps ids (and the student's mastery) for topics that survive a rebuild.
  const keepIds: string[] = [];
  for (const [i, s] of stations.entries()) {
    const evidence = evidenceByIndex[i];
    const { data: station, error } = await supabase
      .from("concepts")
      .upsert(
        {
          course_id: courseId,
          user_id: userId,
          name: s.name,
          description: s.description,
          parent_id: null,
          level: 1,
          underlying_data: {
            kind: "station",
            order: i,
            examWeight: s.examWeight,
            keyQuestions: s.keyQuestions,
            evidence,
          },
        },
        { onConflict: "course_id,name" },
      )
      .select("id")
      .single();
    if (error || !station) {
      console.error("[line-map] station upsert failed:", error?.message);
      continue;
    }
    keepIds.push(station.id);

    const { data: stops } = await supabase
      .from("concepts")
      .upsert(
        s.subtopics.map((sub, j) => ({
          course_id: courseId,
          user_id: userId,
          name: sub.name,
          description: sub.brief,
          parent_id: station.id,
          level: 2,
          underlying_data: { kind: "stop", order: j },
        })),
        { onConflict: "course_id,name" },
      )
      .select("id");
    keepIds.push(...(stops ?? []).map((r) => r.id as string));
  }

  // Remove earlier map topics that this rebuild dropped (and any old mind-map nodes).
  const { data: old } = await supabase
    .from("concepts")
    .select("id")
    .eq("course_id", courseId)
    .eq("user_id", userId)
    .not("underlying_data", "is", null);
  const stale = (old ?? []).map((r) => r.id as string).filter((id) => !keepIds.includes(id));
  if (stale.length) await supabase.from("concepts").delete().in("id", stale);
}

/** Reads the stored line map with the student's mastery. Empty array if none built yet. */
export async function loadLineMap(supabase: SupabaseClient, courseId: string, userId: string): Promise<Station[]> {
  const { data: rows } = await supabase
    .from("concepts")
    .select("id, name, description, parent_id, level, underlying_data")
    .eq("course_id", courseId)
    .eq("user_id", userId)
    .in("underlying_data->>kind", ["station", "stop"]);
  const all = (rows ?? []) as Array<{
    id: string;
    name: string;
    description: string | null;
    parent_id: string | null;
    underlying_data: Record<string, unknown> | null;
  }>;
  if (!all.length) return [];

  const { data: mastery } = await supabase
    .from("mastery_scores")
    .select("concept_id, score, updated_at")
    .eq("user_id", userId)
    .in("concept_id", all.map((r) => r.id));
  const m = new Map((mastery ?? []).map((r) => [r.concept_id as string, Number(r.score)]));
  const when = new Map((mastery ?? []).map((r) => [r.concept_id as string, (r.updated_at as string | null) ?? null]));

  const stations = all.filter((r) => r.underlying_data?.kind === "station");
  return stations
    .map((r) => {
      const d = r.underlying_data ?? {};
      const evidence = (d.evidence as Evidence[] | undefined) ?? [];
      const stops: Stop[] = all
        .filter((c) => c.parent_id === r.id && c.underlying_data?.kind === "stop")
        .sort((a, b) => Number(a.underlying_data?.order ?? 0) - Number(b.underlying_data?.order ?? 0))
        .map((c) => ({ id: c.id, name: c.name, brief: c.description ?? "", mastery: m.get(c.id) ?? null }));
      const own = m.get(r.id);
      const known = [own, ...stops.map((s) => s.mastery)].filter((v): v is number => v != null);
      return {
        id: r.id,
        name: r.name,
        description: r.description ?? "",
        order: Number(d.order ?? 0),
        examWeight: Number(d.examWeight ?? 3),
        keyQuestions: (d.keyQuestions as string[] | undefined) ?? [],
        evidence,
        coverage: new Set(evidence.filter((e) => !e.isExamPaper).map((e) => e.documentId)).size,
        examHits: new Set(evidence.filter((e) => e.isExamPaper).map((e) => e.documentId)).size,
        mastery: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
        checkedAt:
          [r.id, ...stops.map((x) => x.id)]
            .map((id) => when.get(id))
            .filter((v): v is string => !!v)
            .sort()
            .at(-1) ?? null,
        stops,
      };
    })
    .sort((a, b) => a.order - b.order);
}
