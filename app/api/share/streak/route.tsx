import { ImageResponse } from "next/og";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";

/**
 * Instagram/WhatsApp story card (1080x1920) of the signed-in user's streak.
 * Same look as app/opengraph-image.tsx. Key content stays inside the middle
 * 1080x1420 so Instagram's top/bottom UI doesn't cover it.
 */
const RED = "#a8312c";
const INK = "#1b1c1f";
const PAPER = "#f7f6f3";

function Logo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24">
      <path
        fill={RED}
        d="M12 6.2c-1.9-1.6-4.6-2.4-7.6-2.2v12.6c3-.2 5.7.6 7.6 2.2 1.9-1.6 4.6-2.4 7.6-2.2V4c-3-.2-5.7.6-7.6 2.2Z"
      />
      <path
        fill="none"
        stroke={RED}
        strokeWidth="1.4"
        strokeLinecap="round"
        d="M2.6 6.4v12c3.6-.3 6.8.5 9.4 2.3 2.6-1.8 5.8-2.6 9.4-2.3v-12"
      />
    </svg>
  );
}

export async function GET() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const [{ data: streak }, { data: profile }] = await Promise.all([
    supabase.from("streaks").select("current_streak, longest_streak").eq("user_id", user.id).maybeSingle(),
    supabase.from("profiles").select("username, college").eq("user_id", user.id).maybeSingle(),
  ]);

  const days = streak?.current_streak ?? 0;
  const longest = Math.max(streak?.longest_streak ?? 0, days);
  const handle = profile?.username ? `@${profile.username}` : (user.name ?? "");
  const college = profile?.college ?? "";
  const headline =
    days === 0 ? "Starting my streak" : days === 1 ? "Day 1. Let's go." : `${days} days of studying, no breaks`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: PAPER,
          color: INK,
          padding: "0 90px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <Logo size={72} />
          <div style={{ fontSize: 44, fontWeight: 700, letterSpacing: 4 }}>LOREBOOK</div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            marginTop: 120,
          }}
        >
          <div style={{ fontSize: 340, lineHeight: 1, fontWeight: 700, color: RED, letterSpacing: -8 }}>{days}</div>
          <div style={{ fontSize: 64, fontWeight: 700, letterSpacing: 10, marginTop: 10 }}>
            DAY STREAK
          </div>
        </div>

        <div style={{ display: "flex", fontSize: 50, textAlign: "center", marginTop: 70, lineHeight: 1.25 }}>
          {headline}
        </div>

        <div style={{ display: "flex", gap: 14, marginTop: 70 }}>
          {Array.from({ length: 7 }, (_, i) => (
            <div
              key={i}
              style={{
                width: 84,
                height: 84,
                borderRadius: 42,
                background: i < Math.min(days, 7) ? RED : "#e4e1da",
              }}
            />
          ))}
        </div>
        <div style={{ display: "flex", fontSize: 34, color: "#6b6a66", marginTop: 26 }}>Longest: {longest} days</div>

        {(handle || college) && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 110 }}>
            {handle && <div style={{ fontSize: 44, fontWeight: 700 }}>{handle}</div>}
            {college && <div style={{ fontSize: 34, color: "#6b6a66", marginTop: 8 }}>{college}</div>}
          </div>
        )}

        <div
          style={{
            display: "flex",
            marginTop: 90,
            padding: "18px 40px",
            borderRadius: 999,
            background: RED,
            color: "#fff",
            fontSize: 36,
          }}
        >
          lorebook.joanathan.in
        </div>
      </div>
    ),
    {
      width: 1080,
      height: 1920,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
