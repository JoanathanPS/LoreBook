import type { SupabaseClient } from "@supabase/supabase-js";

/** Mastery assumed for a concept the student has never been tested on. */
export const DEFAULT_MASTERY = 0.5;

export interface ConceptPriority {
  conceptId: string;
  name: string;
  /** How many past exam papers this concept appears in. */
  frequency: number;
  mastery: number;
  /** frequency × (1 − mastery): likely to be asked and not yet known. */
  priority: number;
}

interface DocConceptRow {
  concept_id: string;
  documents: { is_exam_paper: boolean } | { is_exam_paper: boolean }[] | null;
}

/**
 * Ranks concepts by exam-paper frequency × (1 − mastery). Concepts that never
 * appear in a past paper are dropped, since there is nothing to predict from.
 */
export function rankConceptPriorities(
  concepts: Array<{ id: string; name: string }>,
  frequencyByConcept: Map<string, number>,
  masteryByConcept: Map<string, number>,
): ConceptPriority[] {
  return concepts
    .map((c) => {
      const frequency = frequencyByConcept.get(c.id) ?? 0;
      const mastery = masteryByConcept.get(c.id) ?? DEFAULT_MASTERY;
      return { conceptId: c.id, name: c.name, frequency, mastery, priority: frequency * (1 - mastery) };
    })
    .filter((p) => p.frequency > 0)
    .sort((a, b) => b.priority - a.priority);
}

export interface CoursePriorities {
  priorities: ConceptPriority[];
  /** Every concept with its mastery, for callers that need a fallback ranking. */
  allConcepts: Array<{ conceptId: string; name: string; mastery: number }>;
  examPaperCount: number;
}

/** Loads everything the predictor ranking needs for one course (RLS-scoped). */
export async function loadCoursePriorities(
  supabase: SupabaseClient,
  courseId: string,
): Promise<CoursePriorities> {
  const { data: concepts } = await supabase
    .from("concepts")
    .select("id, name")
    .eq("course_id", courseId);

  const conceptIds = (concepts ?? []).map((c) => c.id as string);

  const [{ data: docConcepts }, { data: mastery }, { count: examPaperCount }] = await Promise.all([
    conceptIds.length
      ? supabase
          .from("document_concepts")
          .select("concept_id, documents(is_exam_paper)")
          .in("concept_id", conceptIds)
          .returns<DocConceptRow[]>()
      : Promise.resolve({ data: [] as DocConceptRow[] }),
    conceptIds.length
      ? supabase.from("mastery_scores").select("concept_id, score").in("concept_id", conceptIds)
      : Promise.resolve({ data: [] as { concept_id: string; score: number }[] }),
    supabase
      .from("documents")
      .select("id", { count: "exact", head: true })
      .eq("course_id", courseId)
      .eq("is_exam_paper", true),
  ]);

  const frequencyByConcept = new Map<string, number>();
  for (const row of docConcepts ?? []) {
    const doc = Array.isArray(row.documents) ? row.documents[0] : row.documents;
    if (doc?.is_exam_paper) {
      frequencyByConcept.set(row.concept_id, (frequencyByConcept.get(row.concept_id) ?? 0) + 1);
    }
  }
  const masteryByConcept = new Map<string, number>(
    (mastery ?? []).map((m) => [m.concept_id as string, Number(m.score)]),
  );

  return {
    priorities: rankConceptPriorities(concepts ?? [], frequencyByConcept, masteryByConcept),
    allConcepts: (concepts ?? []).map((c) => ({
      conceptId: c.id,
      name: c.name,
      mastery: masteryByConcept.get(c.id) ?? DEFAULT_MASTERY,
    })),
    examPaperCount: examPaperCount ?? 0,
  };
}
