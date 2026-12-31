import { z } from "zod";
import { groq } from "@ai-sdk/groq";
import { generateObject } from "ai";
import { withRetry } from "@/lib/ai/retry";
import { normaliseCode } from "./codes";
import { defaultPattern, type ExamPattern, type SyllabusUnit } from "./types";

/**
 * Turns the text of a syllabus PDF into course templates.
 *
 * A university syllabus book holds dozens of courses back to back, each
 * opening with its code and title ("CS3491 ARTIFICIAL INTELLIGENCE AND
 * MACHINE LEARNING  L T P C 3 0 2 4"). We split the text at those headings
 * first, then parse one course per model call: small prompts, parallel, and
 * a student who wants one code costs one call.
 */

// AU-style codes: 2-4 capitals + 4 digits (CS3491, GE3151, MA3354, CCS334).
// Other universities (VTU 21CS42, JNTU) get a looser second pattern.
const CODE = String.raw`(?:[A-Z]{2,4}\s?\d{3,4}[A-Z]?|\d{2}[A-Z]{2,4}\d{2,3}[A-Z]?)`;
const HEADING = new RegExp(String.raw`(?:^|\n)[ \t]*(${CODE})[ \t]+([A-Z][A-Z0-9 ,&/()'.:\-]{6,}?)(?=[ \t]*(?:L[ \t]*T[ \t]*P[ \t]*C|\n|\d[ \t]+\d[ \t]+\d))`, "g");

// SIMATS: a two-digit code, a title in any case, then the L T P C numbers on
// the same line ("UBA 53  Probabilistic Methods and Linear Algebra  3 1 0 4").
const HEADING_SHORT = /(?:^|\n)[ \t]*([A-Z]{2,3}[ \t]?\d{2})[ \t]+([A-Za-z][^\n]{4,90}?)[ \t]+\d[ \t]+\d[ \t]+\d[ \t]*\d[ \t]*(?=\n)/g;

export interface CourseBlock {
  code: string;
  heading: string;
  text: string;
}

/**
 * PDF text extraction sometimes breaks a word in two ("Probabili stic",
 * "regula rization"). Rejoin a pair when the joined word appears elsewhere
 * in the same document and one half is a fragment seen almost nowhere else.
 */
export function repairSplitWords(text: string): string {
  const freq = new Map<string, number>();
  for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) freq.set(w, (freq.get(w) ?? 0) + 1);
  const f = (w: string) => freq.get(w.toLowerCase()) ?? 0;
  return text.replace(/\b([A-Za-z]{2,}) ([a-z]+)\b/g, (whole, a: string, b: string) => {
    const joined = f(a + b);
    if (joined < 2) return whole;
    const fragment = f(a) <= 2 || f(b) <= 2 || (b.length === 1 && joined >= 3);
    return fragment ? a + b : whole;
  });
}

/** Splits syllabus text into one block per course heading. Later duplicates of a code are merged in. */
export function splitCourses(rawText: string): CourseBlock[] {
  const text = repairSplitWords(rawText);
  const hits = [...text.matchAll(HEADING), ...text.matchAll(HEADING_SHORT)]
    .map((m) => ({
      index: (m.index ?? 0) + (m[0].startsWith("\n") ? 1 : 0),
      code: normaliseCode(m[1]),
      heading: m[2].trim(),
    }))
    .sort((a, b) => a.index - b.index);
  // A heading line followed soon by "UNIT I" is a real course start; a code
  // that is only mentioned (curriculum tables, prerequisites) is not.
  const blocks: CourseBlock[] = [];
  for (let i = 0; i < hits.length; i++) {
    const end = i + 1 < hits.length ? hits[i + 1].index : text.length;
    const body = text.slice(hits[i].index, end);
    if (!/\bUNIT\s*[-–:]?\s*(?:I|1)\b/i.test(body.slice(0, 2500))) continue;
    const prev = blocks.find((b) => b.code === hits[i].code);
    if (prev) prev.text += `\n${body}`;
    else blocks.push({ code: hits[i].code, heading: hits[i].heading, text: body });
  }
  return blocks;
}

// Groq strict JSON mode: every key required, "missing" is null.
const parsedSchema = z.object({
  code: z.string(),
  title: z.string(),
  credits: z.number().nullable(),
  units: z.array(
    z.object({
      no: z.number().int(),
      title: z.string(),
      hours: z.number().nullable(),
      topics: z.array(z.string()),
    }),
  ),
  textbooks: z.array(z.string()),
  examPattern: z
    .object({
      durationHours: z.number().nullable(),
      totalMarks: z.number().nullable(),
      parts: z.array(z.object({ name: z.string(), questions: z.number(), marks: z.number(), choice: z.string() })),
    })
    .nullable(),
});

export interface ParsedCourse {
  code: string;
  title: string;
  credits: number | null;
  units: SyllabusUnit[];
  textbooks: string[];
  examPattern: ExamPattern | null;
}

const MODEL = groq("openai/gpt-oss-120b");
// Groq's free tier caps a request near 8k tokens; one course is 4-8k chars.
const BLOCK_CHARS = 14_000;

const PROMPT = `You read one course from an Indian university syllabus and return it as JSON, for example:
{"code": "CS3491", "title": "Artificial Intelligence and Machine Learning", "credits": 4,
 "units": [{"no": 1, "title": "Problem Solving", "hours": 9, "topics": ["Introduction to AI", "AI applications", ...]}],
 "textbooks": ["Stuart Russell and Peter Norvig, Artificial Intelligence: A Modern Approach, Pearson, 4th ed., 2021"],
 "examPattern": null}

Rules:
- Units in order. Split each unit's run-on topic list into separate short topics, keeping the syllabus wording. Drop "Practical", "List of experiments", course outcomes and CO-PO tables.
- hours: the number after the unit title (e.g. "9"); null if missing.
- title in Title Case, not ALL CAPS.
- textbooks: only the TEXT BOOKS list, one string each. Not references.
- examPattern: only if the text states the question paper pattern (parts, questions, marks). Otherwise null.
- Never invent topics that are not in the text.`;

const SMALL = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "with", "via"]);
const ACRONYM = /^(?:[A-Z]{2,}|[A-Z]+\d+|IoT|C\+\+|\.NET|[IVX]+)$/;

/** Title Case for ALL-CAPS syllabus headings; keeps acronyms (AI, IOT, DBMS) as they are. */
export function titleCase(raw: string): string {
  const s = raw.replace(/\s+/g, " ").trim();
  const shouting = !/[a-z]/.test(s);
  return s
    .split(" ")
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (i > 0 && SMALL.has(lower)) return lower;
      if (!shouting) return w.charAt(0).toUpperCase() + w.slice(1);
      if (ACRONYM.test(w) && w.length <= 4 && !/^(?:AND|THE|FOR|WITH)$/.test(w)) return w;
      return lower.replace(/(^|[-/(])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());
    })
    .join(" ");
}

const tidy = (s: string) =>
  s
    .replace(/[\uf0b7\u25cf•▪]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:)])/g, "$1")
    .replace(/\(\s+/g, "(")
    .trim();

/** Splits a unit's run-on topic list at top-level separators (–, ;, ". "), never inside brackets. */
function splitTopics(body: string): string[] {
  // PDF text keeps the typesetting: "K - means" (single spaces) is a hyphen,
  // "Learning -  bagging" (wider gap) separates topics like an en dash.
  const text = tidy(
    body
      .replace(/(\S)[ 	]-[ 	](?=\S)/g, "$1-")
      .replace(/[ 	]*-[ 	]{2,}|[ 	]{2,}-[ 	]*/g, " – "),
  );
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(" || ch === "[") depth++;
    if ((ch === ")" || ch === "]") && depth > 0) depth--;
    const sep = depth === 0 && (ch === ";" || ch === "–" || ch === "—" || (ch === "." && text[i + 1] === " "));
    if (sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out
    .map((t) => t.replace(/^[\s,:-]+|[\s,:.-]+$/g, ""))
    .filter((t) => t.length > 1 && !/^\d+$/.test(t))
    .flatMap((t) => (t.length > 90 ? t.split(/,\s+(?![^()]*\))/) : [t]))
    .map((t) => t.trim())
    .filter((t) => t.length > 1)
    .map((t) => t.charAt(0).toUpperCase() + t.slice(1))
    .slice(0, 30);
}

const UNIT_RE =
  /(?:^|\n)[ \t]*UNIT[ \t]*[-–:]?[ \t]*([IVX]+|\d)\b[ \t.:–-]*([^\n]*?)[ \t]*(\d{1,2})?[ \t]*\n([\s\S]*?)(?=\n[ \t]*UNIT[ \t]*[-–:]?[ \t]*(?:[IVX]+|\d)\b|\n[ \t]*(?:TOTAL\b|\d+[ \t]*PERIODS|PRACTICAL|LIST OF|COURSE OUTCOMES|TEXT[ \t]*BOOKS?|SUGGESTED|LABORATORY|LAB COMPONENT|OUTCOMES)|$)/gi;

const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8 };

/**
 * Reads an Anna University-style course block without a model: "UNIT I
 * TITLE 9" lines, dash-separated topics, "TEXT BOOKS:" list, "L T P C" row.
 * Returns null when the layout doesn't fit, so the caller falls back to the model.
 */
export function parseCourseRules(block: CourseBlock): Omit<ParsedCourse, "examPattern"> | null {
  // Page numbers on their own line interrupt unit bodies.
  const text = block.text.replace(/\n[ \t]*\d{1,3}[ \t]*\n/g, "\n");
  const units: SyllabusUnit[] = [];
  // Nested bullet outlines run together here; the model reads those properly.
  if ((text.match(/[○◦▪]/g) ?? []).length > 5) return null;
  for (const m of text.matchAll(UNIT_RE)) {
    const no = ROMAN[m[1].toUpperCase()] ?? Number(m[1]);
    if (!no || units.some((u) => u.no === no)) continue;
    const title = titleCase(tidy(m[2]).replace(/[\s:–-]+$/, ""));
    const topics = splitTopics(m[4]);
    if (!title || !topics.length) continue;
    units.push({ no, title: title.slice(0, 120), hours: m[3] ? Number(m[3]) : null, topics });
  }
  if (units.length < 3) return null;

  const ltpc = text.match(/L[ \t]*T[ \t]*P[ \t]*C[\s]*(\d+)[ \t]+(\d+)[ \t]+(\d+)[ \t]+(\d+(?:\.\d)?)/);
  const books = text.match(/TEXT[ \t]*BOOKS?[ \t]*:?\s*([\s\S]*?)(?=\n[ \t]*(?:REFERENCES?|REFERENCE BOOKS|WEB|E-?RESOURCES|COURSE OUTCOMES|CO-?PO|$))/i);
  const textbooks = books
    ? books[1]
        .split(/(?:^|\n)[ \t]*\d{1,2}[ \t]*[.)][ \t]+/)
        .map(tidy)
        .filter((b) => b.length > 10)
        .slice(0, 8)
    : [];

  return {
    code: block.code,
    title: titleCase(tidy(block.heading)).slice(0, 160),
    credits: ltpc ? Number(ltpc[4]) : null,
    units: units.sort((a, b) => a.no - b.no),
    textbooks,
  };
}

/**
 * Reads a syllabus page copied out of vstudy (the SIMATS portal). Each topic
 * comes as its number, its text, its course outcome ("CO2") and a sub-topic
 * count, one per line. Topics with the same outcome make one unit.
 */
export function parseOutcomeTopics(block: CourseBlock): Omit<ParsedCourse, "examPattern"> | null {
  const lines = block.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const byOutcome = new Map<number, string[]>();
  let current: string[] | null = null;
  for (const line of lines) {
    const co = line.match(/^CO\s?(\d{1,2})$/i);
    if (/^\d{1,3}$/.test(line)) current = [];
    else if (co && current?.some((l) => /[a-z]{4}/i.test(l))) {
      const no = Number(co[1]);
      byOutcome.set(no, [...(byOutcome.get(no) ?? []), current.join(" ")]);
      current = null;
    } else if (current && !/^\d+ sub-?topics?$/i.test(line)) current.push(line);
  }
  const units = [...byOutcome.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([no, rows]) => {
      const topics = rows.flatMap(splitTopics).slice(0, 30);
      const title = (rows[0].split(/[,;:–]|\. /)[0] ?? "").trim();
      return { no, title: titleCase(title).slice(0, 80) || `Unit ${no}`, hours: null, topics };
    })
    .filter((u) => u.topics.length);
  if (!units.length || units.reduce((n, u) => n + u.topics.length, 0) < 3) return null;
  return { code: block.code, title: titleCase(tidy(block.heading)).slice(0, 160), credits: null, units, textbooks: [] };
}

/** "CSA0710 - COMPUTER NETWORKS" at the top of a vstudy page. */
export function pageHeading(text: string): { code: string; title: string } | null {
  const m = text.match(/(?:^|\n)[ \t]*([A-Z]{2,4}\s?\d{2,4})[ \t]*[-–][ \t]*([^\n]{3,120})/);
  return m ? { code: normaliseCode(m[1]), title: m[2].trim() } : null;
}

/** Unit headings first: a syllabus PDF's CO-PO marks table can look like a vstudy topic list. */
export function parseWithoutModel(block: CourseBlock): Omit<ParsedCourse, "examPattern"> | null {
  return parseCourseRules(block) ?? parseOutcomeTopics(block);
}

/** Rules first (free, instant); the model only for layouts the rules can't read. */
export async function parseCourse(
  block: CourseBlock,
  meta: { university: string; regulation: string },
): Promise<ParsedCourse & { via: "rules" | "model" }> {
  const ruled = parseWithoutModel(block);
  if (ruled) return { ...ruled, examPattern: defaultPattern(meta.university, meta.regulation), via: "rules" };
  return { ...(await parseCourseWithModel(block, meta)), via: "model" };
}

export async function parseCourseWithModel(
  block: CourseBlock,
  meta: { university: string; regulation: string },
): Promise<ParsedCourse> {
  const { object: parsed } = await withRetry(
    () =>
      generateObject({
        model: MODEL,
        schema: parsedSchema,
        system: PROMPT,
        prompt: `University: ${meta.university} ${meta.regulation}\n\nCourse text:\n${block.text.slice(0, BLOCK_CHARS)}`,
        providerOptions: { groq: { reasoningEffort: "low" } },
      }),
    { label: `Syllabus parse (${block.code})` },
  );
  if (!parsed.units.length) throw new Error(`No units found for ${block.code}`);
  const pattern = parsed.examPattern?.parts?.length
    ? {
        durationHours: parsed.examPattern.durationHours,
        totalMarks: parsed.examPattern.totalMarks,
        parts: parsed.examPattern.parts,
      }
    : defaultPattern(meta.university, meta.regulation);
  return {
    code: normaliseCode(parsed.code || block.code),
    title: titleCase(parsed.title).slice(0, 160),
    credits: parsed.credits,
    units: parsed.units.map((u, i) => ({
      no: u.no || i + 1,
      title: titleCase(u.title).slice(0, 120),
      hours: u.hours,
      topics: u.topics.map((t) => t.trim()).filter(Boolean).slice(0, 30),
    })),
    textbooks: parsed.textbooks.slice(0, 8),
    examPattern: pattern,
  };
}
