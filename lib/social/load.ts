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
