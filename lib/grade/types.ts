/** Shapes shared by the grading route, its storage row, and the grade page. */

import type { StructureResult } from "./coach";

// Vercel rejects request bodies over ~4.5 MB before the route runs, so the
// limit sits below that. The browser downsizes larger JPEG/PNG/WebP photos;
// HEIC it can't decode, so an oversized HEIC is refused client-side.
export const GRADE_IMAGE_MAX_BYTES = 4 * 1024 * 1024;

export type StepVerdict = "correct" | "partial" | "missing" | "wrong";

export interface GradeCitation {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  pageRef: number | null;
  timestampRef: number | null;
}

export interface GradeFeedbackItem {
  step: string;
  verdict: StepVerdict;
  marksAwarded: number;
  marksAvailable: number;
  explanation: string;
  citation: GradeCitation | null;
}

export interface GradingAttempt {
  id: string;
  question: string;
  answerTranscript: string;
  awardedMarks: number;
  maxMarks: number;
  summary: string;
  feedback: GradeFeedbackItem[];
  /** Answer-writing coach: layout against the 2/5/10-mark shape. Null on older attempts. */
  structure: StructureResult | null;
  sourceDocumentId: string | null;
  createdAt: string;
}

export interface GradingAttemptRow {
  id: string;
  question: string;
  answer_transcript: string;
  awarded_marks: number | string;
  max_marks: number | string;
  summary: string;
  feedback: GradeFeedbackItem[] | null;
  structure?: StructureResult | null;
  source_document_id: string | null;
  created_at: string;
}

export function attemptFromRow(row: GradingAttemptRow): GradingAttempt {
  return {
    id: row.id,
    question: row.question,
    answerTranscript: row.answer_transcript,
    awardedMarks: Number(row.awarded_marks),
    maxMarks: Number(row.max_marks),
    summary: row.summary,
    feedback: Array.isArray(row.feedback) ? row.feedback : [],
    structure: row.structure && Array.isArray(row.structure.checks) ? row.structure : null,
    sourceDocumentId: row.source_document_id,
    createdAt: row.created_at,
  };
}

export const GRADING_ATTEMPT_COLUMNS =
  "id, question, answer_transcript, awarded_marks, max_marks, summary, feedback, structure, source_document_id, created_at";

/** "p. 4" or "12:05" for a chunk's location, or null. */
export function formatLocation(pageRef: number | null, timestampRef: number | null): string | null {
  if (pageRef) return `p. ${pageRef}`;
  if (timestampRef != null && timestampRef > 0) {
    const t = Number(timestampRef);
    return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  }
  return null;
}

/**
 * Splits past-paper text into likely individual questions ("1.", "Q2", "3)",
 * "(a)" style numbering). Falls back to the whole passage when no numbering
 * is found, so the student can still trim it by hand.
 */
export function extractQuestionCandidates(text: string): string[] {
  const clean = text.replace(/\r/g, "").trim();
  if (!clean) return [];
  const parts = clean
    .split(/\n(?=\s*(?:Q(?:uestion)?\s*\d+|\d{1,2}\s*[.)]\s)\s*)/i)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 15);
  return parts.length > 0 ? parts : [clean.replace(/\s+/g, " ")];
}
