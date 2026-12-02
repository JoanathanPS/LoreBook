/**
 * Memory decay for the Line map: how much of a topic the student still
 * remembers today, from when they last proved it and how strong it was.
 *
 * Forgetting curve R = exp(-t / S): t = days since the topic was last
 * checked, S = stability in days. Stronger mastery forgets more slowly, the
 * way SM-2 intervals grow with each good review. Flashcards linked to the
 * topic tighten it: overdue cards mean the memory is already slipping.
 *
 * Pure, no imports, so `node --experimental-strip-types` can run the check.
 */

export interface MemoryInput {
  /** 0..1, null = never checked. */
  mastery: number | null;
  /** ISO time the mastery was last set (quiz, session, "I know this"). */
  checkedAt: string | null;
  /** Cards from decks linked to the topic. */
  cards?: { total: number; overdue: number };
}

export interface MemoryState {
  /** 0..1 share still remembered now; null when there's nothing to decay. */
  recall: number | null;
  daysSince: number | null;
  /** Fading = was learned, now under 70% recall. */
  state: "fresh" | "fading" | "faded" | "none";
  /** mastery × recall: what the student could show today. */
  effective: number | null;
}

const DAY_MS = 86_400_000;

/** Days until recall drops to ~37% (1/e). 0.5 mastery → ~9 days, 0.9 → ~25 days. */
export function stabilityDays(mastery: number): number {
  const m = Math.max(0, Math.min(1, mastery));
  return 2 + 28 * m * m;
}

export function memoryState(input: MemoryInput, now: Date = new Date()): MemoryState {
  if (input.mastery == null || !input.checkedAt) {
    return { recall: null, daysSince: null, state: "none", effective: input.mastery };
  }
  const t = Math.max(0, (now.getTime() - new Date(input.checkedAt).getTime()) / DAY_MS);
  let recall = Math.exp(-t / stabilityDays(input.mastery));

  if (input.cards && input.cards.total > 0) {
    const cardRecall = 1 - input.cards.overdue / input.cards.total;
    recall = Math.min(recall, 0.3 + 0.7 * cardRecall);
  }
  recall = Math.round(recall * 100) / 100;

  // Only topics the student had actually learned can "fade".
  const learned = input.mastery >= 0.55;
  const state = !learned ? "none" : recall >= 0.7 ? "fresh" : recall >= 0.4 ? "fading" : "faded";
  return {
    recall,
    daysSince: Math.floor(t),
    state,
    effective: Math.round(input.mastery * recall * 100) / 100,
  };
}
