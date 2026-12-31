"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { canonicalCollege } from "@/lib/colleges";
import type { FriendRow } from "@/lib/social/load";
import { createClient } from "@/lib/supabase/server";

/*
 * None of these call revalidatePath("/settings"): React can leave the button
 * that called it pending forever while it swaps in a page that large
 * (vercel/next.js discussions 82289, 88767). The cards update themselves from
 * what the action returns.
 */

export type ActionResult = { ok: boolean; message: string | null };

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const VISIBILITIES = ["private", "friends", "public"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

function clean(v: FormDataEntryValue | null, max: number): string | null {
  const s = String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  return s === "" ? null : s;
}

/** `college` comes back in its one agreed spelling. */
export async function saveProfile(formData: FormData): Promise<ActionResult & { username?: string; college?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Sign in again." };

  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  if (!USERNAME_RE.test(username)) {
    return { ok: false, message: "Username: 3–20 letters, numbers or _." };
  }
  const rawCollege = clean(formData.get("college"), 80);
  const college = rawCollege && canonicalCollege(rawCollege);
  if (college && college.length < 2) return { ok: false, message: "College name is too short." };
  const visibilityRaw = String(formData.get("visibility") ?? "friends");
  const visibility = (VISIBILITIES as readonly string[]).includes(visibilityRaw) ? visibilityRaw : "friends";

  await supabase.rpc("ensure_profile");
  const { error } = await supabase
    .from("profiles")
    .update({ username, display_name: clean(formData.get("display_name"), 40), college, visibility })
    .eq("user_id", user.id);

  if (error) {
    if (error.code === "23505") return { ok: false, message: "That username is taken." };
    return { ok: false, message: "Couldn't save. Try again." };
  }
  return { ok: true, message: "Saved.", username, college: college ?? "" };
}

export async function suggestColleges(query: string): Promise<string[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc("college_suggestions", { p_query: q.slice(0, 80) });
  return ((data ?? []) as { college: string }[]).map((r) => r.college);
}

const REQUEST_MESSAGES: Record<string, string> = {
  requested: "Request sent.",
  accepted: "You're now friends.",
  already_friends: "You're already friends.",
  already_requested: "Already asked. Waiting on them.",
};

type FriendsResult = ActionResult & { friends?: FriendRow[] };

/** The list after a change; undefined when it couldn't be read, so the card keeps what it has. */
async function friendsNow(supabase: SupabaseClient): Promise<FriendRow[] | undefined> {
  const { data, error } = await supabase.rpc("friends_overview");
  return error ? undefined : ((data ?? []) as FriendRow[]);
}

export async function sendFriendRequest(username: string): Promise<FriendsResult> {
  const name = username.trim().replace(/^@/, "").toLowerCase();
  if (!USERNAME_RE.test(name)) return { ok: false, message: "That's not a valid username." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("friend_request", { p_username: name });
  if (error) return { ok: false, message: error.message.includes("authenticated") ? "Sign in first." : error.message };
  return { ok: true, message: REQUEST_MESSAGES[String(data)] ?? "Done.", friends: await friendsNow(supabase) };
}

export async function respondToFriend(id: string, accept: boolean): Promise<FriendsResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("friend_respond", { p_id: id, p_accept: accept });
  if (error) return { ok: false, message: "Couldn't update. Try again." };
  return { ok: true, message: null, friends: await friendsNow(supabase) };
}

export async function removeFriend(id: string): Promise<FriendsResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("friend_remove", { p_id: id });
  if (error) return { ok: false, message: "Couldn't remove. Try again." };
  return { ok: true, message: null, friends: await friendsNow(supabase) };
}
