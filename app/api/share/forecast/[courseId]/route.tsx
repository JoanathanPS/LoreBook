import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadLineMap } from "@/lib/study/line-map";
import { buildForecast } from "@/lib/study/forecast";
import { MUTED, RED, TRACK, clip, storyImage } from "@/lib/social/story";

/** "Forecast says Unit 3 is 82% likely" story image for one of the user's courses. */
export async function GET(_req: Request, { params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(courseId)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const [{ data: course }, stations, { data: docs }] = await Promise.all([
    supabase.from("courses").select("id, name").eq("id", courseId).maybeSingle<{ id: string; name: string }>(),
    loadLineMap(supabase, courseId, user.id),
    supabase.from("documents").select("id, is_exam_paper").eq("course_id", courseId).eq("status", "ready"),
  ]);
  if (!course) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (stations.length === 0) {
    return NextResponse.json({ error: "No Line map yet. Open the course map first." }, { status: 409 });
  }

  const ready = docs ?? [];
  const papers = ready.filter((d) => d.is_exam_paper).length;
  const top = [...buildForecast(stations, ready.length - papers, papers).rows]
    .sort((a, b) => b.likelihood - a.likelihood)
    .slice(0, 3);
  const lead = top[0];
  const pct = (x: number) => Math.round(x * 100);

  return storyImage(
    <>
      <div style={{ display: "flex", fontSize: 40, color: MUTED, letterSpacing: 6 }}>EXAM FORECAST</div>
      <div style={{ display: "flex", fontSize: 56, fontWeight: 700, marginTop: 16, textAlign: "center" }}>
        {clip(course.name, 34)}
      </div>
      <div style={{ display: "flex", fontSize: 260, lineHeight: 1, fontWeight: 700, color: RED, marginTop: 70 }}>
        {`${pct(lead.likelihood)}%`}
      </div>
      <div style={{ display: "flex", fontSize: 50, marginTop: 20, textAlign: "center" }}>
        {`chance ${clip(lead.station.name, 30)} comes up`}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 34, marginTop: 90, width: "100%" }}>
        {top.slice(1).map((r) => (
          <div key={r.station.id} style={{ display: "flex", flexDirection: "column", gap: 12, width: "100%" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 38 }}>
              <span>{clip(r.station.name, 32)}</span>
              <span style={{ fontWeight: 700 }}>{`${pct(r.likelihood)}%`}</span>
            </div>
            <div style={{ display: "flex", width: "100%", height: 22, borderRadius: 11, background: TRACK }}>
              <div
                style={{ display: "flex", width: `${pct(r.likelihood)}%`, height: 22, borderRadius: 11, background: RED }}
              />
            </div>
          </div>
        ))}
      </div>
    </>,
    papers > 0 ? `From ${papers} past ${papers === 1 ? "paper" : "papers"} + my notes` : "From my notes",
  );
}
