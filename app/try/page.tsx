import type { Metadata } from "next";
import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEMO_QUESTIONS, demoVisitor, loadDemoSettings } from "@/lib/demo";
import { loadLineMap } from "@/lib/study/line-map";
import { buildForecast } from "@/lib/study/forecast";
import { TryApp } from "@/components/try/TryApp";

export const metadata: Metadata = {
  title: "Try LoreBook · no sign-up",
  description: "Explore a sample course: cited answers and a line map of its topics with an exam forecast.",
};

export const dynamic = "force-dynamic";

/** Signed-out tour of a real sample course, with 2 live questions. */
export default async function TryPage() {
  const demo = await loadDemoSettings().catch(() => null);
  if (!demo) {
    return (
      <main style={{ maxWidth: "32rem", margin: "20vh auto", padding: "0 1.5rem", textAlign: "center" }}>
        <h1>The demo is being set up</h1>
        <p style={{ color: "var(--muted-foreground)" }}>Check back shortly, or sign up free and use your own material.</p>
        <Link href="/login?mode=signup">Sign up free</Link>
      </main>
    );
  }

  const admin = createAdminClient();
  const [stations, { data: docs }, visitor] = await Promise.all([
    loadLineMap(admin, demo.courseId, demo.userId),
    admin.from("documents").select("id, title, is_exam_paper").eq("course_id", demo.courseId).eq("status", "ready"),
    demoVisitor(),
  ]);
  const { data: left } = await admin.rpc("demo_questions_left", {
    p_visitor: visitor.visitor,
    p_ip_hash: visitor.ipHash,
    p_per_visitor: DEMO_QUESTIONS,
  });
  const papers = (docs ?? []).filter((d) => d.is_exam_paper).length;
  const forecast = buildForecast(stations, (docs ?? []).length - papers, papers);

  return (
    <TryApp
      courseId={demo.courseId}
      courseName={demo.courseName}
      sourceTitles={(docs ?? []).map((d) => d.title as string)}
      samples={demo.samples}
      stations={stations}
      forecast={forecast}
      questionsLeft={typeof left === "number" ? left : DEMO_QUESTIONS}
    />
  );
}
