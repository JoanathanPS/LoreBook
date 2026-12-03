import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/library",
  "/document",
  "/chat",
  "/study",
  "/reels",
  "/map",
  "/course",
  "/forecast",
  "/live",
  "/lore",
  "/join",
  "/class",
  "/c/",
  "/settings",
  "/plan",
  "/grade",
  "/welcome",
];

export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  // Lets server layouts know the page being opened (e.g. to come back after /welcome).
  request.headers.set("x-pathname", pathname + request.nextUrl.search);
  const isProtected = PROTECTED_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix),
  );

  const cookies = request.cookies.getAll();
  const hasAuthCookie = cookies.some((c) =>
    // Match both the single cookie (`sb-<ref>-auth-token`) and the chunked
    // variants Supabase uses for large sessions (`sb-<ref>-auth-token.0`, `.1`, …).
    c.name.startsWith("sb-") && c.name.includes("-auth-token"),
  );

  // Fast path: If route is protected and user has no auth cookie at all, redirect immediately
  if (isProtected && !hasAuthCookie) {
    const redirectUrl = new URL("/login", request.url);
    redirectUrl.searchParams.set("redirectTo", pathname);
    return NextResponse.redirect(redirectUrl);
  }

  // Fast path: If route is not protected and has no auth cookies, pass through with zero overhead
  if (!isProtected && !hasAuthCookie) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // getClaims refreshes an expired session (writing new cookies via setAll)
  // and verifies the JWT, locally when the project uses asymmetric signing
  // keys, so most navigations skip the Auth server round trip getUser needs.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims?.sub ? data.claims : null;

  // Live quiz guests are anonymous Supabase users: they may play, nothing else.
  if (user?.is_anonymous === true && (isProtected || pathname.startsWith("/api/"))) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Sign up to use this." }, { status: 403 });
    }
    return NextResponse.redirect(new URL("/play", request.url));
  }

  if (!user && isProtected) {
    const redirectUrl = new URL("/login", request.url);
    redirectUrl.searchParams.set("redirectTo", pathname);
    return NextResponse.redirect(redirectUrl);
  }

  return supabaseResponse;
}
