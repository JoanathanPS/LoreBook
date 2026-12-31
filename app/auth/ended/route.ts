import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Where the app sends a device that was signed out from another one: clears
 * its cookies and opens the login page. Checks first, so a link to this
 * address can't sign anyone out.
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: active } = await supabase.rpc("touch_device", { p_user_agent: request.headers.get("user-agent") ?? "" });
  if (active !== false) return NextResponse.redirect(new URL("/library", request.url));
  await supabase.auth.signOut({ scope: "local" });
  return NextResponse.redirect(new URL("/login?ended=1", request.url));
}
