import { looksLikeExamPaper } from "@/lib/ingest/detect-exam-paper";
import { normaliseCode } from "./codes";

/**
 * What a student just handed over, decided from its text alone (no model).
 * Safe to run in the browser, so pasted text can be checked before sending.
 */
export type UploadKind = "syllabus" | "course_list" | "exam_paper" | "notes";

export interface ListedCourse {
  code: string;
  title: string;
  credits: number | null;
}

const CODE = String.raw`(?:[A-Z]{2,4}[ \t]?\d{2,4}[A-Z]?|\d{2}[A-Z]{2,4}\d{2,3}[A-Z]?)`;
// "1 | CSA07 | Computer Networks | 3 0 2 4", with spaces, tabs, commas or pipes between.
const ROW = new RegExp(String.raw`^(?:[^\n]*?[\s,|])?(${CODE})[\s,|:–-]+([A-Za-z][^\n]*?)[\s,|]*((?:\d+(?:\.\d+)?[\s,|]*)*)$`);
const CODE_ALONE = new RegExp(`^${CODE}$`);
const MIN_LIST = 6;

/** The rows of a program's course list: code, title and credits. Codes on their own line take the next line as title. */
export function parseCourseList(text: string): ListedCourse[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const found = new Map<string, ListedCourse>();
  const add = (code: string, title: string, numbers: string) => {
    const key = normaliseCode(code);
    const clean = title.replace(/[\s,|:–-]+$/, "").replace(/\s+/g, " ").trim();
    if (found.has(key) || clean.length < 4 || clean.length > 120 || !/[a-z]{3}/i.test(clean)) return;
    const last = numbers.match(/\d+(?:\.\d+)?/g)?.at(-1);
    const credits = last && Number(last) <= 30 ? Number(last) : null;
    found.set(key, { code: key, title: clean, credits });
  };
  lines.forEach((line, i) => {
    if (CODE_ALONE.test(line)) {
      const next = lines[i + 1] ?? "";
      if (/^[A-Za-z]/.test(next) && !CODE_ALONE.test(next)) add(line, next, /^[\d.\s]+$/.test(lines[i + 2] ?? "") ? lines[i + 2] : "");
      return;
    }
    const m = line.match(ROW);
    if (m) add(m[1], m[2], m[3]);
  });
  return [...found.values()];
}

/** Units listed close together, next to words only a syllabus uses. Lecture notes have pages between units. */
function looksLikeSyllabus(text: string): boolean {
  const outcomes = text.match(/^\s*CO\s?\d{1,2}\s*$/gim)?.length ?? 0;
  if (outcomes >= 3 && /syllabus|topics?\b/i.test(text)) return true;
  const units = [...text.matchAll(/(?:^|\n)[ \t]*UNIT[ \t]*[-–:]?[ \t]*(?:[IVX]+|\d)\b/gi)].map((m) => m.index ?? 0);
  const close = units.slice(1).filter((at, i) => at - units[i] < 3500).length;
  return close >= 2 && /course (?:outcomes?|objectives?)|text\s*books?|L\s*T\s*P\s*C|\bperiods\b|syllabus/i.test(text);
}

export function classifyUpload(title: string, text: string): UploadKind {
  if (looksLikeSyllabus(text)) return "syllabus";
  if (looksLikeExamPaper(title, text)) return "exam_paper";
  const rows = parseCourseList(text).length;
  const lines = text.split("\n").filter((l) => l.trim()).length;
  // A few codes inside a long document are mentions, not a list.
  if (rows >= MIN_LIST && rows * 12 >= lines) return "course_list";
  return "notes";
}

/** Long pasted text that is a syllabus or course list rather than a question. */
export function pastedSyllabusKind(text: string): "syllabus" | "course_list" | null {
  if (text.length < 200) return null;
  const kind = classifyUpload("", text);
  return kind === "syllabus" || kind === "course_list" ? kind : null;
}

function hasSaveethaCodes(text: string): boolean {
  const codes = parseCourseList(text).map((c) => c.code);
  return codes.length >= MIN_LIST && codes.filter((c) => /^[A-Z]{2}A\d{2}(?:\d{2})?$/.test(c)).length > codes.length / 2;
}

/** University and regulation named in the file name or text, or given away by Saveetha's code shape (CSA07, UBA53). */
export function namedIn(title: string, text: string): { university: string | null; regulation: string | null } {
  // "R-2025_list": an underscore counts as a letter to \b.
  const head = `${title.replace(/_/g, " ")}\n${text.slice(0, 6000)}`;
  const university = /saveetha school of engineering|\bsimats\b/i.test(head)
    ? "SIMATS Engineering"
    : /anna university/i.test(head)
      ? "Anna University"
      : hasSaveethaCodes(text)
        ? "SIMATS Engineering"
        : null;
  const reg = head.match(/\bR[ -]?(20\d\d)\b/) ?? head.match(/\bregulations?\b[^\n\d]{0,12}(20\d\d)\b/i);
  return { university, regulation: reg ? `R${reg[1]}` : null };
}
