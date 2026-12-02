/**
 * Live quiz plan limits. NOT ENFORCED yet (no paying users): every game
 * gets the technical ceiling. The numbers come from what Supabase and Groq
 * can carry; see docs/LIVE_QUIZ_PLAN.md "Plans and limits".
 *
 * Flip ENFORCE_PLAN_LIMITS once there is a paid plan to sell.
 */

export const ENFORCE_PLAN_LIMITS = false;

export interface LivePlan {
  id: "free" | "classroom" | "school";
  name: string;
  /** Questions AI may draft into one game. */
  draftQuestions: number;
  /** Players in one game at once. */
  playersPerGame: number;
}

export const LIVE_PLANS: Record<LivePlan["id"], LivePlan> = {
  free: { id: "free", name: "Free", draftQuestions: 10, playersPerGame: 40 },
  classroom: { id: "classroom", name: "Classroom", draftQuestions: 30, playersPerGame: 100 },
  school: { id: "school", name: "School", draftQuestions: 50, playersPerGame: 200 },
};

/**
 * Hard ceilings, whatever the plan:
 * - 50 questions: save_live_questions (migration 0028).
 * - 200 players: join_live_game; also the Supabase Free realtime cap of 200
 *   concurrent connections for the whole project.
 */
export const MAX_QUESTIONS = 50;
export const MAX_PLAYERS = 200;

/** Draft sizes offered on /live/new. */
export const DRAFT_SIZES = [5, 10, 15, 20, 30, 50];

/** Questions per model call; bigger drafts run several calls in parallel. */
export const DRAFT_BATCH = 10;

/** Rough wait shown before drafting (one call ≈ 15 s, calls run in parallel). */
export function draftSeconds(count: number): number {
  const calls = Math.ceil(count / DRAFT_BATCH);
  return 15 + Math.max(0, calls - 1) * 4;
}

export function draftLimit(): number {
  return ENFORCE_PLAN_LIMITS ? LIVE_PLANS.free.draftQuestions : MAX_QUESTIONS;
}
