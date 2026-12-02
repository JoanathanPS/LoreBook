import type { VoiceSource } from "@/lib/voice/types";

export type VivaStyle = "friendly" | "strict" | "rapid";
export const VIVA_STYLES: { value: VivaStyle; label: string; blurb: string }[] = [
  { value: "friendly", label: "Friendly internal", blurb: "Warm, gives hints, lets you think." },
  { value: "strict", label: "Strict external", blurb: "Formal and probing. No hints until you're stuck." },
  { value: "rapid", label: "Rapid-fire", blurb: "Short questions, quick answers, lots of ground." },
];
export const VIVA_LENGTHS = [5, 10, 20] as const;

/** One rubric point: what a full answer must say. `source` indexes plan.sources. */
export interface RubricPoint {
  text: string;
  marks: number;
  source: number | null;
}

/** A planned question, drafted from the notes before the viva starts. */
export interface VivaPlanItem {
  id: string; // "q1", "q2", ...
  topic: string;
  question: string;
  marks: number;
  rubric: RubricPoint[];
  /** Easier follow-up for a weak answer. */
  probe: string;
  /** Harder follow-up for a strong answer. */
  harder: string;
}

export interface VivaPlan {
  items: VivaPlanItem[];
  sources: VoiceSource[];
}

export type Verdict = "strong" | "partial" | "weak";

/** Shaky or wrong claim from an answer, with what the notes say. */
export interface ShakyClaim {
  quote: string;
  correction: string;
  source: number | null;
}

export interface TurnEvaluation {
  verdict: Verdict;
  score: number;
  max: number;
  hit: string[];
  missed: string[];
  claims: ShakyClaim[];
  /** What the examiner should do next. */
  next: "probe" | "harder" | "next";
  /** One-line remark the examiner may say. */
  remark: string;
}

export interface VivaReport {
  score: number;
  max: number;
  summary: string;
  strongest: string[];
  weakest: string[];
  practise: string[];
  topics: { topic: string; score: number; max: number }[];
  claims: (ShakyClaim & { topic: string })[];
  speech: { fillers: number; fillerWords: Record<string, number>; words: number; answers: number };
}

/** Questions to plan for a viva of this length and style. */
export function questionCount(minutes: number, style: VivaStyle): number {
  const base = minutes <= 5 ? 3 : minutes <= 10 ? 5 : 8;
  return style === "rapid" ? Math.round(base * 1.6) : base;
}
