import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { currentSemester, loadWrapped } from "@/lib/social/load";
import { MUTED, RED, clip, storyImage } from "@/lib/social/story";

/** Study Wrapped story image for this semester (or ?all=1 for all time). */
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const all = request.nextUrl.searchParams.get("all") === "1";
  const sem = currentSemester();
  const from = all ? new Date(Date.UTC(2020, 0, 1)) : sem.from;
  const w = await loadWrapped(supabase, from, sem.to);
  if (!w) return NextResponse.json({ error: "Could not load your stats" }, { status: 500 });

  const tiles: [string, string][] = [
    [String(w.active_days), w.active_days === 1 ? "day studied" : "days studied"],
    [String(w.questions_asked), "questions asked"],
    [String(w.quizzes), w.quiz_avg !== null ? `quizzes, ${w.quiz_avg}% avg` : "quizzes"],
    [String(w.uploads), "notes uploaded"],
    [String(w.longest_streak), "day best streak"],
    [w.karma.toLocaleString("en-IN"), "karma"],
  ];

  return storyImage(
    <>
      <div style={{ display: "flex", fontSize: 40, color: MUTED, letterSpacing: 6 }}>
        {all ? "ALL TIME" : sem.label.toUpperCase()}
      </div>
      <div style={{ display: "flex", fontSize: 92, fontWeight: 700, marginTop: 16 }}>Study Wrapped</div>
      {w.top_course && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 60 }}>
          <div style={{ display: "flex", fontSize: 38, color: MUTED }}>Most studied</div>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 700, color: RED, marginTop: 8, textAlign: "center" }}>
            {clip(w.top_course, 26)}
          </div>
        </div>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 28, marginTop: 70, width: "100%" }}>
        {tiles.map(([n, label]) => (
          <div
            key={label}
            style={{
              display: "flex",
              flexDirection: "column",
              width: 436,
              padding: "30px 34px",
              borderRadius: 32,
              background: "#fff",
              border: "2px solid #e4e1da",
            }}
          >
            <div style={{ display: "flex", fontSize: 84, fontWeight: 700, lineHeight: 1 }}>{n}</div>
            <div style={{ display: "flex", fontSize: 34, color: MUTED, marginTop: 10 }}>{label}</div>
          </div>
        ))}
      </div>
    </>,
  );
}
