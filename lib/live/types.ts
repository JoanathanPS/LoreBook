/** Shared shapes for the Live quiz (migration 0028). */

export interface LiveCitation {
  document: string;
  page: number | null;
  /** Imported question whose answer the AI worked out: the host should check it. */
  checkAnswer?: boolean;
}

/** A question as the host edits it. `correct` never reaches players before reveal. */
export interface LiveQuestionDraft {
  prompt: string;
  choices: string[];
  correct: number;
  explanation: string;
  citation: LiveCitation | null;
  time_limit: number;
}

export type LiveMode = "live" | "self";
export type LiveStatus = "draft" | "lobby" | "question" | "reveal" | "finished";

export interface LiveGameRow {
  id: string;
  host_id: string;
  course_id: string | null;
  title: string;
  mode: LiveMode;
  status: LiveStatus;
  pin: string | null;
  current_index: number;
  question_started_at: string | null;
  paused_at: string | null;
  opens_until: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  join_policy: JoinPolicy;
  roster: string[] | null;
  join_locked: boolean;
  shuffle: boolean;
  auto_advance: number | null;
  expires_at: string | null;
}

export type JoinPolicy = "anyone" | "accounts" | "roster";

export interface LivePlayerRow {
  id: string;
  game_id: string;
  user_id: string;
  nickname: string;
  score: number;
  streak: number;
  correct_count: number;
  answered_count: number;
  self_index: number;
  kicked: boolean;
  joined_at: string;
  finished_at: string | null;
}

export interface LiveAnswerRow {
  id: number;
  game_id: string;
  player_id: string;
  idx: number;
  choice: number | null;
  correct: boolean;
  elapsed_ms: number;
  points: number;
}

/** What get_live_state returns to a player. */
export interface PlayerState {
  kicked?: boolean;
  server_now: string;
  game: {
    id: string;
    title: string;
    mode: LiveMode;
    status: LiveStatus;
    current_index: number;
    paused: boolean;
    opens_until: string | null;
    question_count: number;
    closed: boolean;
  };
  me: {
    nickname: string;
    score: number;
    streak: number;
    correct_count: number;
    answered_count: number;
    self_index: number;
    rank: number;
    players: number;
  };
  question: {
    idx: number;
    /** Where this question falls for this player (0-based). */
    position: number;
    prompt: string;
    choices: string[];
    time_limit: number;
    started_at: string;
    my_choice: number | null;
    answered: boolean;
    shuffled: boolean;
  } | null;
  reveal: {
    correct_index: number;
    explanation: string;
    ai_explanation: string | null;
    citation: LiveCitation | null;
    my_choice: number | null;
    my_correct: boolean;
    my_points: number;
  } | null;
  top: { nickname: string; score: number; correct_count: number }[] | null;
}

/** Self-paced answer feedback from submit_live_answer. */
export interface SelfAnswerResult {
  accepted: boolean;
  idx: number;
  position: number;
  late: boolean;
  choice: number | null;
  correct: boolean;
  correct_index: number;
  explanation: string;
  citation: LiveCitation | null;
  points: number;
  streak: number;
}

export const DEFAULT_TIME_LIMIT = 20;
export const TIME_LIMITS = [5, 10, 20, 30, 45, 60, 90, 120];

export function citationLabel(c: LiveCitation | null | undefined): string | null {
  if (!c?.document) return null;
  return c.page ? `${c.document}, p. ${c.page}` : c.document;
}

/** Points for a correct answer, mirroring submit_live_answer (for display only). */
export function pointsFor(elapsedMs: number, limitS: number): number {
  const limit = limitS * 1000;
  return Math.round(1000 * (1 - Math.min(elapsedMs, limit) / limit / 2));
}
