import type { SupabaseClient } from "@supabase/supabase-js";

export interface MyProfile {
  username: string | null;
  display_name: string | null;
  college: string | null;
  visibility: "private" | "friends" | "public";
  referral_code: string;
  quota_bonus_until: string | null;
  badges: string[];
}

export interface FriendRow {
  id: string;
  kind: "friend" | "incoming" | "outgoing";
  other_id: string;
  username: string | null;
  display_name: string | null;
  college: string | null;
  current_streak: number | null;
  studying: string | null;
  since: string;
}

export interface SocialData {
  profile: MyProfile | null;
  friends: FriendRow[];
  invited: number;
  streak: { current: number; longest: number };
}

/** Everything the Account page's social cards need. Missing migration -> empty. */
export async function loadSocial(supabase: SupabaseClient, userId: string): Promise<SocialData> {
  const [profileRes, friendsRes, invitedRes, streakRes] = await Promise.all([
    supabase.rpc("ensure_profile"),
    supabase.rpc("friends_overview"),
    supabase.from("referrals").select("id", { count: "exact", head: true }).eq("referrer", userId),
    supabase.from("streaks").select("current_streak, longest_streak").eq("user_id", userId).maybeSingle(),
  ]);
  const p = profileRes.data as MyProfile | null;
  return {
    profile: p && p.referral_code ? p : null,
    friends: (friendsRes.data ?? []) as FriendRow[],
    invited: invitedRes.count ?? 0,
    streak: {
      current: streakRes.data?.current_streak ?? 0,
      longest: streakRes.data?.longest_streak ?? 0,
    },
  };
}

/** A username suggestion from a name or email, shaped to the username rule. */
export function suggestUsername(name: string | null, email: string | null): string {
  const base = (name || email?.split("@")[0] || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 16);
  return base.length >= 3 ? base : "";
}

export interface BoardRow {
  rank: number;
  user_id: string;
  username: string;
  display_name: string | null;
  college: string | null;
  karma: number;
  current_streak: number | null;
  is_me: boolean;
}

export interface CollegeRow {
  rank: number;
  college: string;
  members: number;
  karma: number;
  invites: number;
  is_mine: boolean;
}

export interface Boards {
  friends: BoardRow[];
  college: BoardRow[];
  colleges: CollegeRow[];
}

/** The three leaderboards. Missing migration 0040 -> empty lists. */
export async function loadBoards(supabase: SupabaseClient): Promise<Boards> {
  const [f, c, cc] = await Promise.all([
    supabase.rpc("leaderboard", { p_scope: "friends" }),
    supabase.rpc("leaderboard", { p_scope: "college" }),
    supabase.rpc("college_leaderboard"),
  ]);
  return {
    friends: (f.data ?? []) as BoardRow[],
    college: (c.data ?? []) as BoardRow[],
    colleges: (cc.data ?? []) as CollegeRow[],
  };
}

export interface Wrapped {
  active_days: number;
  questions_asked: number;
  quizzes: number;
  quiz_avg: number | null;
  uploads: number;
  answers_graded: number;
  live_games: number;
  flashcards: number;
  top_course: string | null;
  longest_streak: number;
  karma: number;
  friends: number;
}

/** Indian university semesters: Jan–Jun and Jul–Dec. */
export function currentSemester(now = new Date()): { from: Date; to: Date; label: string } {
  const y = now.getFullYear();
  const odd = now.getMonth() >= 6;
  const from = new Date(Date.UTC(y, odd ? 6 : 0, 1));
  const to = new Date(Date.UTC(odd ? y + 1 : y, odd ? 0 : 6, 1));
  return { from, to, label: odd ? `Jul–Dec ${y}` : `Jan–Jun ${y}` };
}

export async function loadWrapped(supabase: SupabaseClient, from: Date, to: Date): Promise<Wrapped | null> {
  const { data, error } = await supabase.rpc("my_wrapped", {
    p_from: from.toISOString(),
    p_to: to.toISOString(),
  });
  if (error || !data) return null;
  return data as Wrapped;
}
