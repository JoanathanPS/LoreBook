/**
 * Is this upload a past exam paper (or a question bank) rather than notes,
 * slides or a textbook? Decided from the layout cues Indian university papers
 * share: "Part A/B/C", marks in brackets, "Time: 3 Hours", "Answer ALL
 * questions", "(Or)" between 11(a)/11(b), register-number boxes, and a
 * filename like "CS3491 Nov Dec 2023 QP.pdf".
 *
 * Pure and cheap: runs on the extracted text during ingest. The uploader can
 * always flip the result with the chip on the source.
 */

const SAMPLE_CHARS = 12_000;
const THRESHOLD = 4;

interface Cue {
  pattern: RegExp;
  weight: number;
  /** Matches needed before the cue counts (for cues common in notes too). */
  min?: number;
}

const TEXT_CUES: Cue[] = [
  { pattern: /\bpart\s*[-–—:]?\s*[abc]\b/gi, weight: 2, min: 2 },
  { pattern: /\btime\s*[:.]?\s*(?:3|three|2|two|1\s*½|90\s*min)\w*\s*(?:hours?|hrs?)?/gi, weight: 1 },
  { pattern: /\bmax(?:imum|\.)?\s*marks?\s*[:.]?\s*\d{2,3}/gi, weight: 2 },
  { pattern: /\banswer\s+(?:all|any)\b/gi, weight: 2 },
  { pattern: /\(\s*or\s*\)/gi, weight: 2, min: 2 },
  { pattern: /\(\s*\d{1,2}\s*(?:marks?|m)?\s*\)/gi, weight: 2, min: 4 },
  { pattern: /\b\d{1,2}\s*[x×]\s*\d{1,2}\s*=\s*\d{2,3}\b/g, weight: 2 },
  { pattern: /\b(?:question\s+paper\s+code|reg(?:ister|\.)?\s*no\.?|roll\s+no\.?)/gi, weight: 2 },
  { pattern: /\bdegree\s+examinations?\b/gi, weight: 2 },
  {
    pattern: /\b(?:nov(?:ember)?|apr(?:il)?|may|dec(?:ember)?|jan(?:uary)?|june?)\s*[/–-]?\s*(?:nov|dec|may|june?|apr|jan)?\w*\s*(?:20\d\d|\d\d)\b.{0,40}\bexam/gi,
    weight: 1,
  },
  { pattern: /\b(?:internal\s+assessment|model\s+exam(?:ination)?|cia\s*[-–]?\s*\d|cat\s*[-–]?\s*\d|unit\s+test)\b/gi, weight: 2 },
  { pattern: /\bquestion\s+bank\b/gi, weight: 3 },
  { pattern: /^\s*1[1-6]\s*[.)]?\s*\(\s*a\s*\)/gim, weight: 2 },
];

const TITLE_CUES: Cue[] = [
  { pattern: /\b(?:question\s*papers?|qp|pyqs?|previous\s*years?|past\s*papers?|question\s*bank|qb)\b/i, weight: 4 },
  { pattern: /\b(?:model\s*exam|internal|cia|cat\s*\d|end\s*sem|semester\s*exam|univ(?:ersity)?\s*exam)\b/i, weight: 3 },
  { pattern: /\b(?:nov|dec|apr|may|jan|jun)\w*[\s_-]*(?:nov|dec|apr|may|jan|jun)?\w*[\s_-]*(?:20)?\d\d\b/i, weight: 1 },
  // Named as teaching material: the text has to make the case on its own.
  { pattern: /\b(?:notes?|lecture|slides?|ppt|chapter|textbook|handout|lab\s*manual)\b/i, weight: -3 },
];

function score(text: string, cues: Cue[]): number {
  let total = 0;
  for (const cue of cues) {
    const hits = text.match(cue.pattern)?.length ?? 0;
    if (hits >= (cue.min ?? 1)) total += cue.weight;
  }
  return total;
}

export function looksLikeExamPaper(title: string, text: string): boolean {
  const name = title.replace(/\.[a-z0-9]+$/i, "").replace(/[_]+/g, " ");
  return score(name, TITLE_CUES) + score(text.slice(0, SAMPLE_CHARS), TEXT_CUES) >= THRESHOLD;
}
