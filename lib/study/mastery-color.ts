import { interpolateRgb } from "d3-interpolate";

// Resolved hex twins of --destructive / --gilt / --chart-2 (globals.css) —
// SVG/canvas contexts (react-flow's minimap, d3 interpolation) can't
// resolve CSS custom properties, so the raw values are duplicated here.
export const MASTERY_STOPS = {
  low: "#7b3232",
  mid: "#a07c3e",
  high: "#4b6a4e",
} as const;

export const RISK_STOPS = {
  high: "#7b3232",
  moderate: "#a07c3e",
  low: "#4b6a4e",
} as const;

const { low: LOW, mid: MID, high: HIGH } = MASTERY_STOPS;

/** Smooth continuous mastery → color, for graph nodes/minimap. */
export function masteryColor(mastery: number): string {
  if (mastery < 0.5) return interpolateRgb(LOW, MID)(mastery / 0.5);
  return interpolateRgb(MID, HIGH)((mastery - 0.5) / 0.5);
}

// ---------------------------------------------------------------------------
// Ink density — mastery as how "written in" a page is.
//
// A concept with low mastery is a faint pencil sketch; as mastery rises it
// is drafted, then fully inked in oxblood. Components set `data-ink={stage}`
// and let CSS decide stroke and weight; `inkColor` exists for SVG/canvas
// contexts (react-flow minimap) that can't read CSS custom properties.
// Hex twins of --pencil and --ink in globals.css.
// ---------------------------------------------------------------------------

export const INK_STOPS = {
  pencil: "#857c6b",
  ink: "#7b3232",
} as const;

export type InkStage = "sketch" | "pencil" | "draft" | "inked";

export const INK_STAGES: readonly InkStage[] = ["sketch", "pencil", "draft", "inked"];

export const INK_STAGE_LABEL: Record<InkStage, string> = {
  sketch: "Started",
  pencil: "Learning",
  draft: "Nearly there",
  inked: "Mastered",
};

/** Mastery (0–1) → how inked the page is. */
export function inkStage(mastery: number | null | undefined): InkStage {
  const m = mastery ?? 0;
  if (m < 0.3) return "sketch";
  if (m < 0.55) return "pencil";
  if (m < 0.8) return "draft";
  return "inked";
}

/** Continuous pencil-grey → oxblood, for SVG/canvas fills. */
export function inkColor(mastery: number | null | undefined): string {
  const m = Math.min(1, Math.max(0, mastery ?? 0));
  return interpolateRgb(INK_STOPS.pencil, INK_STOPS.ink)(m);
}

/** Risk-based color calculation: priority score >= 2.5 is high risk, 1.0-2.4 is moderate, < 1.0 is low */
export function riskColor(riskScore: number): string {
  if (riskScore >= 2.5) return RISK_STOPS.high;
  if (riskScore >= 1.0) return RISK_STOPS.moderate;
  return RISK_STOPS.low;
}
