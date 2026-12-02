import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

const REF_COOKIE = "lb_ref";

/** Claims the invite code saved by /r/<code>, then forgets it. */
export async function POST(request: NextRequest) {
  const code = request.cookies.get(REF_COOKIE)?.value ?? "";
  if (!code) return NextResponse.json({ status: "none" });

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("claim_referral", { p_code: code });
  if (error) {
    if (/not authenticated/i.test(error.message)) {
      return NextResponse.json({ status: "signed_out" }, { status: 401 });
    }
    return NextResponse.json({ status: "error" }, { status: 500 });
  }

  const res = NextResponse.json({ status: String(data) });
  res.cookies.set(REF_COOKIE, "", { maxAge: 0, path: "/" });
  return res;
}
