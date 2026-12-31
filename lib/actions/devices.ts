"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type Result = { error?: string };

export async function endDevice(id: string): Promise<Result> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "That device isn't signed in." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("end_device", { p_session: id });
  if (error) {
    console.error("[devices] end failed:", error.message);
    return { error: "Couldn't sign that device out. Try again." };
  }
  revalidatePath("/settings");
  return {};
}

export async function endOtherDevices(): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "others" });
  if (error) {
    console.error("[devices] end others failed:", error.message);
    return { error: "Couldn't sign the others out. Try again." };
  }
  revalidatePath("/settings");
  return {};
}
