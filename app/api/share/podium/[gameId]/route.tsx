import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { INK, MUTED, RED, TRACK, clip, storyImage } from "@/lib/social/story";

interface Podium {
  title: string;
  finished: boolean;
  is_host: boolean;
  players: number;
  top: { nickname: string; score: number }[];
  me: { nickname: string; score: number; rank: number } | null;
}

const MEDAL = ["#c9a227", "#9aa0a6", "#b0703c"];
const HEIGHTS = [420, 300, 220];

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Live quiz podium story image. Host or players of that game only (the RPC checks). */
export async function GET(_req: Request, { params }: { params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(gameId)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const { data } = await supabase.rpc("live_podium", { p_game: gameId });
  const p = data as Podium | null;
  if (!p) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // On screen: 2nd, 1st, 3rd.
  const order = [1, 0, 2].filter((i) => p.top[i]);
  const headline = p.me
    ? p.me.rank === 1
      ? "I won the live quiz"
      : `I came ${ordinal(p.me.rank)} of ${p.players}`
    : `${p.players} ${p.players === 1 ? "player" : "players"} took my quiz`;

  return storyImage(
    <>
      <div style={{ display: "flex", fontSize: 40, color: MUTED, letterSpacing: 6 }}>LIVE QUIZ</div>
      <div style={{ display: "flex", fontSize: 64, fontWeight: 700, marginTop: 16, textAlign: "center" }}>
        {clip(p.title, 36)}
      </div>
      <div style={{ display: "flex", fontSize: 54, marginTop: 40, color: RED, fontWeight: 700, textAlign: "center" }}>
        {headline}
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 24, marginTop: 90 }}>
        {order.map((i) => (
          <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 270 }}>
            <div style={{ display: "flex", fontSize: 40, fontWeight: 700, color: INK, marginBottom: 6 }}>
              {clip(p.top[i].nickname, 12)}
            </div>
            <div style={{ display: "flex", fontSize: 32, color: MUTED, marginBottom: 18 }}>
              {p.top[i].score.toLocaleString("en-IN")}
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                justifyContent: "center",
                width: "100%",
                height: HEIGHTS[i],
                background: i === 0 ? RED : TRACK,
                borderRadius: "24px 24px 0 0",
                paddingTop: 24,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 96,
                  height: 96,
                  borderRadius: 48,
                  background: MEDAL[i],
                  color: "#fff",
                  fontSize: 52,
                  fontWeight: 700,
                }}
              >
                {i + 1}
              </div>
            </div>
          </div>
        ))}
      </div>
    </>,
    p.me ? `${p.me.score.toLocaleString("en-IN")} points as ${clip(p.me.nickname, 16)}` : undefined,
  );
}
