import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasAdminConfig } from "@/lib/supabase/admin";
import { loadPlanData } from "@/lib/study/plan-data";
import { composeHourPlan, dateInZone } from "@/lib/study/compose-plan";
import { toMinutes, fromMinutes } from "@/lib/study/hour-plan";
import type { Stop } from "@/lib/study/timetable";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SITE = "https://lorebook.joanathan.in";

/**
 * The study plan as an iCalendar file. Two ways in:
 *  - signed in: /api/plan/ics downloads it once;
 *  - ?token=<calendar_token>: a private feed URL Google/Apple Calendar can
 *    subscribe to (they fetch without cookies, so the token is the key).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");

  let supabase;
  let userId: string | null = null;
  if (token) {
    if (!UUID_RE.test(token) || !hasAdminConfig()) return new Response("Not found", { status: 404 });
    supabase = createAdminClient();
    const { data } = await supabase.from("study_availability").select("user_id").eq("calendar_token", token).maybeSingle();
    userId = (data?.user_id as string | undefined) ?? null;
    if (!userId) return new Response("Not found", { status: 404 });
  } else {
    supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user || user.is_anonymous) return new Response("Sign in first", { status: 401 });
    userId = user.id;
  }

  const data = await loadPlanData(supabase, userId);
  const tz = data.timeZone;
  const today = dateInZone(new Date(), tz);
  const days = composeHourPlan(data, today, (iso) => dateInZone(new Date(iso), tz));

  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LoreBook//Study plan//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:LoreBook study plan",
    `X-WR-TIMEZONE:${tz}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    "X-PUBLISHED-TTL:PT6H",
  ];

  const local = (date: string, hhmm: string) => `${date.replace(/-/g, "")}T${hhmm.replace(":", "")}00`;
  const event = (uid: string, date: string, start: string, minutes: number, summary: string, description: string, link: string, alarm: boolean) => {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}@lorebook.joanathan.in`,
      `DTSTAMP:${stamp}`,
      `DTSTART;TZID=${tz}:${local(date, start)}`,
      `DTEND;TZID=${tz}:${local(date, fromMinutes(toMinutes(start) + minutes))}`,
      `SUMMARY:${esc(summary)}`,
      `DESCRIPTION:${esc(description)}`,
      `URL:${link}`,
    );
    if (alarm) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(summary)}`, "TRIGGER:-PT10M", "END:VALARM");
    lines.push("END:VEVENT");
  };

  for (const day of days) {
    for (const s of day.sessions) {
      event(
        s.key.replace(/[|:]/g, "-"),
        day.date,
        s.start,
        s.minutes,
        sessionTitle(s.stop, s.extra),
        `${s.stop.courseName}. Open LoreBook to start, then tick it off so your plan rebalances.`,
        `${SITE}${stopPath(s.stop)}`,
        true,
      );
    }
    for (const e of day.exams) {
      event(`exam-${e.courseId}-${day.date}`, day.date, e.time ?? "09:00", 180, `Exam: ${e.courseName}`, "Good luck. Enter your marks in LoreBook afterwards.", `${SITE}/plan`, false);
    }
  }
  lines.push("END:VCALENDAR");

  return new Response(lines.map(fold).join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": token ? "inline; filename=lorebook.ics" : "attachment; filename=lorebook-plan.ics",
      "Cache-Control": "private, max-age=900",
    },
  });
}

function sessionTitle(s: Stop, extra: boolean): string {
  if (s.kind === "concept") return `${extra ? "Practice" : s.stage === "learn" ? "Learn" : s.stage === "final" ? "Final review" : "Review"}: ${s.name}`;
  if (s.kind === "flashcards") return `Flashcards: ${s.deckTitle}`;
  return "Study";
}

function stopPath(s: Stop): string {
  if (s.kind === "flashcards") return `/study/flashcards/${s.deckId}`;
  if (s.kind === "concept") return `/chat/${s.courseId}?q=${encodeURIComponent(`Quiz me on ${s.name}.`)}&tutor=1`;
  return "/plan";
}

function esc(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** RFC 5545: lines over 75 octets continue on the next line after a space. */
function fold(line: string): string {
  if (line.length <= 74) return line;
  const parts: string[] = [];
  for (let i = 0; i < line.length; i += 73) parts.push((i ? " " : "") + line.slice(i, i + 73));
  return parts.join("\r\n");
}
