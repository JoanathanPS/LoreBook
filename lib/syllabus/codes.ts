import { isSimats } from "@/lib/colleges";

/** Course codes: CS3491, CCS334 (Anna), 21CS42 (VTU), CSA07 and CSA0710 (SIMATS). */
export const CODE_IN_TEXT = /\b(?:[A-Z]{2,4}\s?\d{2,4}[A-Z]?|\d{2}[A-Z]{2,4}\d{2,3}[A-Z]?)\b/i;

export function normaliseCode(code: string): string {
  return code.replace(/\s+/g, "").toUpperCase();
}

/**
 * SIMATS prints a class code, CSA0710: course CSA07, class 10. Every class
 * of a course shares one syllabus, so the course part is what matters.
 * Returns null when the code doesn't have that shape.
 */
export function simatsCourseCode(code: string): string | null {
  return /^[A-Z]{2}A\d{4}$/.test(code) ? code.slice(0, 5) : null;
}

/** The code a syllabus is stored under at this university. */
export function syllabusCode(raw: string, university: string): string {
  const code = normaliseCode(raw);
  return (isSimats(university) && simatsCourseCode(code)) || code;
}

/** "r-2025" and "R 2025" are R2025. */
export function normaliseRegulation(raw: string): string {
  return raw.replace(/[\s-]+/g, "").toUpperCase().slice(0, 20);
}
