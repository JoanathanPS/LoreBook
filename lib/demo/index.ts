import { createHash, randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

/** Live questions a signed-out visitor gets per day, and the site-wide cap. */
export const DEMO_QUESTIONS = 2;
export const DEMO_DAILY_CAP = Number(process.env.DEMO_DAILY_CAP ?? 300);
const COOKIE = "lb_demo";

export interface DemoSample {
  question: string;
  answer: string;
  sources: Array<{ index: number; documentTitle: string; pageRef: number | null }>;
}

export interface DemoSettings {
  courseId: string;
  userId: string;
  courseName: string;
  samples: DemoSample[];
}

/** The demo course, or null when it hasn't been seeded (scripts/seed-demo.ts). */
export async function loadDemoSettings(): Promise<DemoSettings | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("demo_settings")
    .select("course_id, user_id, samples, courses(name)")
    .maybeSingle();
  if (!data?.course_id || !data.user_id) return null;
  const course = Array.isArray(data.courses) ? data.courses[0] : data.courses;
  return {
    courseId: data.course_id,
    userId: data.user_id,
    courseName: (course?.name as string | undefined) ?? "Sample course",
    samples: (data.samples as DemoSample[]) ?? [],
  };
}

/**
 * Who is asking: a random id in a long-lived cookie, plus a salted hash of
 * the IP so clearing cookies doesn't reset the limit. The raw IP is never stored.
 */
export async function demoVisitor(): Promise<{ visitor: string; ipHash: string; isNew: boolean }> {
  const jar = await cookies();
  const h = await headers();
  const existing = jar.get(COOKIE)?.value;
  const visitor = existing && /^[0-9a-f-]{36}$/.test(existing) ? existing : randomUUID();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "unknown";
  const salt = process.env.CRON_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "lorebook";
  const ipHash = createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
  return { visitor, ipHash, isNew: visitor !== existing };
}

export const DEMO_COOKIE = COOKIE;
