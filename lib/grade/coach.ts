/**
 * Answer-writing coach: the shape an Indian university examiner expects for
 * a short (2-mark), medium (5-mark) or long (10/13/15/16-mark) answer.
 * Pure, so the grade page, the marker prompt and the model answer share it.
 */

export type AnswerSize = "short" | "medium" | "long";

export interface AnswerPart {
  id: string;
  label: string;
  hint: string;
  /** Some parts only matter when the topic has a diagram / an example / a formula. */
  optional?: boolean;
}

export interface AnswerTemplate {
  size: AnswerSize;
  title: string;
  length: string;
  time: string;
  parts: AnswerPart[];
}

export const TEMPLATES: Record<AnswerSize, AnswerTemplate> = {
  short: {
    size: "short",
    title: "2-mark answer",
    length: "3 to 5 lines",
    time: "about 3 minutes",
    parts: [
      { id: "definition", label: "Definition", hint: "One crisp sentence in textbook words." },
      { id: "keypoint", label: "Key point", hint: "One feature, formula or property that proves you know it." },
      { id: "example", label: "Example", hint: "A one-line example or tiny sketch if it fits.", optional: true },
    ],
  },
  medium: {
    size: "medium",
    title: "5-mark answer",
    length: "about one page",
    time: "8 to 10 minutes",
    parts: [
      { id: "definition", label: "Definition / intro", hint: "Define the term and say where it's used." },
      { id: "diagram", label: "Diagram", hint: "Neat, labelled, with a caption. Draw it early.", optional: true },
      { id: "points", label: "3 to 4 points", hint: "Each point as a short heading plus one or two lines." },
      { id: "example", label: "Example", hint: "A worked example, formula or real use." },
      { id: "conclusion", label: "One-line conclusion", hint: "Sum up or state the result." },
    ],
  },
  long: {
    size: "long",
    title: "10 to 16-mark answer",
    length: "2.5 to 4 pages",
    time: "20 to 25 minutes",
    parts: [
      { id: "intro", label: "Introduction", hint: "Two or three lines: what it is and why it matters." },
      { id: "definition", label: "Definition", hint: "The exact definition, underlined." },
      { id: "diagram", label: "Labelled diagram", hint: "Big, labelled, captioned: examiners mark diagrams separately.", optional: true },
      { id: "points", label: "6 to 8 headed points", hint: "Headings or numbered points, each explained in 2 to 4 lines." },
      { id: "derivation", label: "Steps / derivation / working", hint: "Every step shown with units, if the topic has maths.", optional: true },
      { id: "example", label: "Example or application", hint: "A worked example, case or real-world use." },
      { id: "compare", label: "Merits / demerits or comparison", hint: "A short table if the question invites it.", optional: true },
      { id: "conclusion", label: "Conclusion", hint: "Two lines tying it back to the question." },
    ],
  },
};

/** Which shape a question of this many marks needs. */
export function sizeFor(marks: number | null | undefined): AnswerSize {
  if (!marks || marks <= 0) return "medium";
  if (marks <= 3) return "short";
  if (marks <= 7) return "medium";
  return "long";
}

export interface StructureCheck {
  part: string;
  label: string;
  status: "done" | "weak" | "missing" | "not-needed";
  note: string;
}

export interface StructureResult {
  size: AnswerSize;
  checks: StructureCheck[];
  /** The single change that would most improve the layout. */
  tip: string;
}

/** Template as prompt lines for the marker and the model-answer writer. */
export function templateBrief(size: AnswerSize): string {
  const t = TEMPLATES[size];
  return `Expected shape for a ${t.title} (${t.length}, ${t.time}):\n${t.parts
    .map((p) => `- [${p.id}] ${p.label}${p.optional ? " (only if the topic has one)" : ""}: ${p.hint}`)
    .join("\n")}`;
}
