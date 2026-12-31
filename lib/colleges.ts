/**
 * One spelling per college. The Lore groups students by the exact college
 * name, so "Saveetha", "SIMATS" and "saveetha university" must not become
 * three groups.
 */
export const SIMATS = "SIMATS Engineering";
export const SIMATS_REGULATION = "R2025";

export function isSimats(name: string | null | undefined): boolean {
  const n = (name ?? "").trim().toLowerCase();
  // SIMATS also runs medical, dental, law and nursing colleges, and Saveetha
  // Engineering College is a separate (Anna University) college.
  if (/dental|medical|law|nursing|physio|pharmac|saveetha engineering college/.test(n)) return false;
  return /\bsimats\b/.test(n) || /^saveetha$/.test(n) || /\bsaveetha (school of engineering|institute|university)\b/.test(n);
}

export function canonicalCollege(name: string): string {
  const clean = name.trim().replace(/\s+/g, " ");
  return isSimats(clean) ? SIMATS : clean;
}

/** College known from a college email address, e.g. 12345.simats@saveetha.com. */
export function collegeFromEmail(email: string | null | undefined): string | null {
  return /simats@saveetha\.com$/i.test(email ?? "") ? SIMATS : null;
}

/** What the syllabus form starts with for a student at this college. */
export function syllabusDefaults(college: string | null | undefined): { university: string; regulation: string } {
  return isSimats(college)
    ? { university: SIMATS, regulation: SIMATS_REGULATION }
    : { university: "Anna University", regulation: "R2021" };
}
