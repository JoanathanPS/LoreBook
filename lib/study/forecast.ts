import type { Station } from "./line-map";

/**
 * Exam Forecast: how likely each line-map station is to be examined, and how
 * ready the student is for it. Pure scoring, no AI call.
 *
 * Signals (each 0–1):
 *  - weight:   the topic's exam weight from the course outline (1–5)
 *  - coverage: share of the course's teaching sources that cover it
 *  - papers:   share of past exam papers that cover it (strongest signal)
 * Without past papers the forecast still works and says it is less certain.
 */

export interface ForecastRow {
  station: Station;
  likelihood: number; // 0–1
  readiness: number | null; // 0–1, null = never checked
  /** likelihood × gap in readiness: what to study first. */
  urgency: number;
  status: "study" | "review" | "ready";
  reasons: string[];
}

export interface Forecast {
  rows: ForecastRow[];
  examPapers: number;
  confidence: "low" | "medium" | "high";
}

const UNCHECKED_READINESS = 0.35;

export function buildForecast(stations: Station[], teachingDocs: number, examPapers: number): Forecast {
  const rows = stations.map((s) => {
    const weight = (s.examWeight - 1) / 4;
    const coverage = teachingDocs ? Math.min(1, s.coverage / Math.max(1, Math.min(teachingDocs, 4))) : 0;
    const papers = examPapers ? s.examHits / examPapers : 0;

    // With one source every topic is "covered by 100% of sources", which says
    // nothing, so the course outline's weight carries more of the score.
    const coverageShare = teachingDocs <= 1 ? 0.15 : 0.4;
    const raw = examPapers
      ? 0.5 * papers + 0.3 * weight + 0.2 * coverage
      : (1 - coverageShare) * weight + coverageShare * coverage;
    // Keep the board honest: nothing is ever certain, nothing is ever zero.
    const likelihood = Math.round((0.1 + raw * 0.85) * 20) / 20;

    const readiness = s.mastery;
    const effective = readiness ?? UNCHECKED_READINESS;
    const urgency = likelihood * (1 - effective);
    const status: ForecastRow["status"] = effective >= 0.8 ? "ready" : urgency >= 0.35 ? "study" : "review";

    const reasons: string[] = [];
    if (s.examHits) reasons.push(`In ${s.examHits} of your ${examPapers} past ${examPapers === 1 ? "paper" : "papers"}`);
    if (s.coverage) reasons.push(`Taught in ${s.coverage} of your ${teachingDocs} ${teachingDocs === 1 ? "source" : "sources"}`);
    if (s.examWeight >= 4) reasons.push("A core topic of the course");
    else if (s.examWeight <= 2) reasons.push("A side topic of the course");

    return { station: s, likelihood, readiness, urgency, status, reasons };
  });

  rows.sort((a, b) => b.urgency - a.urgency || b.likelihood - a.likelihood);

  return {
    rows,
    examPapers,
    confidence: examPapers >= 3 ? "high" : examPapers >= 1 ? "medium" : "low",
  };
}
