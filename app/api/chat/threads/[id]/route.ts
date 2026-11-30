import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** The current title of one of your chats (the server names new chats after their first answer). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) return new Response("Not authenticated", { status: 401 });

  const { data } = await supabase
    .from("chat_threads")
    .select("id, course_id, title, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (!data) return new Response("Not found", { status: 404 });
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
