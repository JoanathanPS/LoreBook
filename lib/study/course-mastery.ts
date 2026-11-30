/**
 * Row shape of `mastery_scores.select("score, concepts!inner(course_id)")`.
 * PostgREST may return the embedded concept as an object or a one-item
 * array depending on how it infers the relationship, so accept both.
 */
export interface CourseMasteryRow {
  score: number | string | null;
  concepts: { course_id: string } | { course_id: string }[] | null;
}

/** Mean mastery (0–1) per course id; courses with no scores are absent. */
export function averageMasteryByCourse(rows: CourseMasteryRow[] | null | undefined): Map<string, number> {
  const sums = new Map<string, { total: number; count: number }>();
  for (const row of rows ?? []) {
    const concept = Array.isArray(row.concepts) ? row.concepts[0] : row.concepts;
    const score = Number(row.score);
    if (!concept?.course_id || !Number.isFinite(score)) continue;
    const entry = sums.get(concept.course_id) ?? { total: 0, count: 0 };
    entry.total += score;
    entry.count += 1;
    sums.set(concept.course_id, entry);
  }
  const out = new Map<string, number>();
  for (const [courseId, { total, count }] of sums) out.set(courseId, total / count);
  return out;
}
