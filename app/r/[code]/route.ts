import { NextResponse, type NextRequest } from "next/server";

const REF_COOKIE = "lb_ref";

/**
 * Invite link: remembers the code for 30 days and sends the visitor to sign up.
 * The code is claimed after sign-in by <ReferralClaimer /> (POST /api/referral/claim).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const clean = code.toLowerCase();
  const signedIn = request.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
  const target = new URL(signedIn ? "/dashboard" : "/login?mode=signup&via=invite", request.url);
  const res = NextResponse.redirect(target);
  if (/^[a-z0-9]{4,12}$/.test(clean)) {
    res.cookies.set(REF_COOKIE, clean, {
      maxAge: 60 * 60 * 24 * 30,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production",
    });
  }
  return res;
}
