/** A course template: the official syllabus for one code (migration 0033). */

export interface SyllabusUnit {
  no: number;
  title: string;
  hours: number | null;
  topics: string[];
}

export interface ExamPart {
  name: string;
  questions: number;
  marks: number;
  /** "all" = answer every question; "either-or" = 11(a) OR 11(b); "any N" kept as text. */
  choice: string;
}

export interface ExamPattern {
  durationHours: number | null;
  totalMarks: number | null;
  parts: ExamPart[];
}

export interface CourseTemplate {
  id: string;
  university: string;
  regulation: string;
  code: string;
  title: string;
  department: string | null;
  semester: number | null;
  credits: number | null;
  units: SyllabusUnit[];
  exam_pattern: ExamPattern | null;
  textbooks: string[];
  status: "draft" | "approved" | "rejected";
  origin: "official" | "student";
  created_by: string | null;
}

export const TEMPLATE_COLUMNS =
  "id, university, regulation, code, title, department, semester, credits, units, exam_pattern, textbooks, status, origin, created_by";

/**
 * Anna University R2021 end-semester theory paper: Part A 10 x 2, Part B
 * 5 x 13 (either-or), Part C 1 x 15 (either-or), 3 hours, 100 marks. Used
 * when an AU syllabus doesn't spell the pattern out (most don't).
 */
export const ANNA_UNIVERSITY_R2021_PATTERN: ExamPattern = {
  durationHours: 3,
  totalMarks: 100,
  parts: [
    { name: "Part A", questions: 10, marks: 2, choice: "all" },
    { name: "Part B", questions: 5, marks: 13, choice: "either-or" },
    { name: "Part C", questions: 1, marks: 15, choice: "either-or" },
  ],
};

export function defaultPattern(university: string, regulation: string): ExamPattern | null {
  if (/anna/i.test(university) && /2021|r21/i.test(regulation)) return ANNA_UNIVERSITY_R2021_PATTERN;
  return null;
}

/** "Anna University · R2021 · CS3491" */
export function templateLabel(t: Pick<CourseTemplate, "university" | "regulation" | "code">): string {
  return [t.university, t.regulation, t.code].filter(Boolean).join(" · ");
}

/** "Part A 10 × 2 · Part B 5 × 13 · Part C 1 × 15 · 3 h · 100 marks" */
export function patternLabel(p: ExamPattern | null): string {
  if (!p) return "";
  const parts = p.parts.map((x) => `${x.name} ${x.questions} × ${x.marks}`);
  if (p.durationHours) parts.push(`${p.durationHours} h`);
  if (p.totalMarks) parts.push(`${p.totalMarks} marks`);
  return parts.join(" · ");
}
