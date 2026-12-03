import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserId } from "@/lib/supabase/session-user";
import { getTeacherClass, gradedPercent, loadClassDashboard, vivaPercent } from "@/lib/class/load";

export const maxDuration = 30;

function cell(v: string | number | null | undefined) {
  const s = v == null ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const pct = (v: number | null | undefined) => (v == null ? "" : Math.round(v * 100));
const day = (v: string | null) => (v ? new Date(v).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "");

/** One row per student: everything on the class dashboard, as marks. Opens in Excel / Sheets. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const userId = await requireUserId(supabase);
  if (!userId) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const cls = await getTeacherClass(supabase, userId, id);
  if (!cls) return NextResponse.json({ error: "Only the class teacher can download marks." }, { status: 403 });

  const d = await loadClassDashboard(cls);
  const live = [...d.live].reverse();
  const assignments = [...d.assignments].reverse();
  const header = [
    "Roll no",
    "Name",
    "Joined",
    "Last active",
    "Mastery %",
    ...live.map((g) => `Live: ${g.title} (/${g.questions})`),
    "Viva avg %",
    "Vivas",
    "Graded answers avg %",
    "Graded answers",
    ...assignments.map((a) => `Assigned: ${a.title}`),
    ...d.stations.map((s) => `Station: ${s.name} %`),
  ];
  const rows = d.students.map((s) => {
    const vivas = d.vivas.filter((v) => v.userId === s.userId).map(vivaPercent).filter((v): v is number => v != null);
    const graded = d.graded.filter((g) => g.userId === s.userId).map(gradedPercent);
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    return [
      s.rollNo,
      s.name,
      day(s.joinedAt),
      day(s.lastActive),
      pct(s.mastery),
      ...live.map((g) => (s.userId in g.byStudent ? g.byStudent[s.userId] : "")),
      pct(avg(vivas)),
      vivas.length,
      pct(avg(graded)),
      graded.length,
      ...assignments.map((a) => {
        const c = d.completion[a.id]?.[s.userId];
        if (!c?.done) return a.kind === "flashcards" && c?.value ? `${c.value}/${a.minCards} cards` : "Not done";
        return a.kind === "flashcards" ? "Done" : `Done ${pct(c.value)}%`;
      }),
      ...d.stations.map((st) => pct(st.byStudent[s.userId])),
    ];
  });
  const csv = "﻿" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  const name = `${cls.courseName.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "class"}-marks-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
