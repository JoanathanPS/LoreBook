"use server";

import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";

export type ThreadActionResult = { ok: true } | { ok: false; error: string };

const MAX_TITLE = 80;

export async function renameThread(threadId: string, title: string): Promise<ThreadActionResult> {
  const clean = title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
  if (!clean) return { ok: false, error: "A chat needs a name." };

  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return { ok: false, error: "You're signed out. Sign in and try again." };

  const { error } = await supabase
    .from("chat_threads")
    .update({ title: clean })
    .eq("id", threadId)
    .eq("user_id", userId);
  return error ? { ok: false, error: "Couldn't rename that chat. Try again." } : { ok: true };
}

export async function deleteThread(threadId: string): Promise<ThreadActionResult> {
  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return { ok: false, error: "You're signed out. Sign in and try again." };

  const { error } = await supabase
    .from("chat_threads")
    .delete()
    .eq("id", threadId)
    .eq("user_id", userId);
  return error ? { ok: false, error: "Couldn't delete that chat. Try again." } : { ok: true };
}
