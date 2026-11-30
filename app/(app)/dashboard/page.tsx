import type { CSSProperties } from "react";
import Link from "next/link";
import Image from "next/image";
import { redirect } from "next/navigation";
import { ArrowRight, Flame, Library, MessageSquare, Settings, Star, Target } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { signOut } from "@/lib/actions/auth";
import { GradientMesh } from "@/components/marketing/GradientMesh";
import { Button } from "@/components/ui/button";
import { Eyebrow, InkBar } from "@/components/ui/Marginalia";
import { Volume } from "@/components/library/Volume";
import { AccuracyTrend } from "@/components/charts/AccuracyTrend";
import { MasteryBars } from "@/components/charts/MasteryBars";
import { CommandPaletteTrigger } from "@/components/command/CommandPaletteTrigger";
import { SoundToggle } from "@/components/audio/SoundToggle";
import { artifactHref } from "@/lib/study/artifact-links";
import { courseAccent } from "@/lib/study/course-accent";
import { averageMasteryByCourse, type CourseMasteryRow } from "@/lib/study/course-mastery";
import styles from "./page.module.css";

interface MasteryJoinRow {
  score: number;
  concepts: { name: string } | { name: string }[] | null;
}

interface CourseSummaryRow {
  id: string;
  name: string;
  created_at: string | null;
  documents: { count: number }[] | null;
}

interface ActivityRow {
  course_id: string;
  created_at: string | null;
}

interface PractiseArtifactRow {
  id: string;
  kind: string;
  course_id: string;
}

function time(value: string | null | undefined): number {
  return value ? new Date(value).getTime() || 0 : 0;
}

function lastStudiedLabel(at: number): string | null {
  if (!at) return null;
  const days = Math.floor((Date.now() - at) / 86_400_000);
  if (days <= 0) return "Last opened today";
  if (days === 1) return "Last opened yesterday";
  if (days < 30) return `Last opened ${days} days ago`;
  return `Last opened ${new Date(at).toLocaleDateString("en", { month: "short", day: "numeric" })}`;
}

export default async function DashboardPage() {
  const supabase = await createClient();
  // The session check and every data read are independent (RLS scopes each
  // read to the same JWT), so start them all at once and redirect after.
  const [
    user,
    { data: rpcSummary, error: rpcErr },
    { data: courseRows },
    { data: lastChat },
    { data: lastDoc },
    { data: courseMasteryRows },
    { data: practiseRows },
  ] = await Promise.all([
    getSessionUser(supabase),
    supabase.rpc("get_dashboard_summary"),
    supabase
      .from("courses")
      .select("id, name, created_at, documents(count)")
      .order("created_at", { ascending: false })
      .returns<CourseSummaryRow[]>(),
    supabase
      .from("chat_messages")
      .select("course_id, created_at")
      .order("created_at", { ascending: false })
      .limit(1)
      .returns<ActivityRow[]>(),
    supabase
      .from("documents")
      .select("course_id, created_at")
      .order("created_at", { ascending: false })
      .limit(1)
      .returns<ActivityRow[]>(),
    supabase
      .from("mastery_scores")
      .select("score, concepts!inner(course_id)")
      .returns<CourseMasteryRow[]>(),
    supabase
      .from("study_artifacts")
      .select("id, kind, course_id")
      .eq("status", "ready")
      .in("kind", ["flashcard_deck", "quiz"])
      .order("created_at", { ascending: false })
      .limit(30)
      .returns<PractiseArtifactRow[]>(),
  ]);
  if (!user) redirect("/login");

  let streakData = { current_streak: 0, longest_streak: 0, xp: 0 };
  let attemptsData: Array<{ score: number; taken_at: string }> = [];
  let masteryData: Array<{ name: string; score: number }> = [];
  let dueCards = 0;
  let docCount = 0;
  let artCount = 0;

  // 1. Single-roundtrip RPC query (started above, alongside the session check)
  if (!rpcErr && rpcSummary) {
    const summary = rpcSummary as {
      streak?: { current_streak: number; longest_streak: number; xp: number };
      attempts?: Array<{ score: number; taken_at: string }>;
      mastery?: Array<{ concept_name?: string; score: number }>;
      due_count?: number;
      document_count?: number;
      artifact_count?: number;
    };
    streakData = summary.streak ?? streakData;
    attemptsData = summary.attempts ?? [];
    masteryData = (summary.mastery ?? []).map((m) => ({
      name: m.concept_name ?? "Unknown",
      score: m.score ?? 0,
    }));
    dueCards = summary.due_count ?? 0;
    docCount = summary.document_count ?? 0;
    artCount = summary.artifact_count ?? 0;
  } else {
    // 2. Fallback parallel queries
    const nowIso = new Date().toISOString();
    const [
      { data: streaks },
      { data: attempts },
      { data: masteryRows },
      { count: dueCount },
      { count: documentCount },
      { count: artifactCount },
    ] = await Promise.all([
      supabase.from("streaks").select("current_streak, longest_streak, xp").maybeSingle(),
      supabase
        .from("quiz_attempts")
        .select("score, taken_at")
        .order("taken_at", { ascending: false })
        .limit(20),
      supabase
        .from("mastery_scores")
        .select("score, concepts(name)")
        .order("updated_at", { ascending: false })
        .limit(12)
        .returns<MasteryJoinRow[]>(),
      supabase
        .from("flashcards")
        .select("id", { count: "exact", head: true })
        .lte("due_at", nowIso),
      supabase.from("documents").select("id", { count: "exact", head: true }),
      supabase.from("study_artifacts").select("id", { count: "exact", head: true }),
    ]);

    streakData = {
      current_streak: streaks?.current_streak ?? 0,
      longest_streak: streaks?.longest_streak ?? 0,
      xp: streaks?.xp ?? 0,
    };
    attemptsData = attempts ?? [];
    masteryData = (masteryRows ?? []).map((row) => {
      const concept = Array.isArray(row.concepts) ? row.concepts[0] : row.concepts;
      return { name: concept?.name ?? "Unknown", score: row.score };
    });
    dueCards = dueCount ?? 0;
    docCount = documentCount ?? 0;
    artCount = artifactCount ?? 0;
  }

  // "Continue where you left off": the course of the most recent chat or
  // upload, falling back to the newest course.
  const courses = courseRows ?? [];
  const masteryByCourse = averageMasteryByCourse(courseMasteryRows);
  const activity = [...(lastChat ?? []), ...(lastDoc ?? [])].sort(
    (a, b) => time(b.created_at) - time(a.created_at),
  );
  const recent =
    courses.find((c) => c.id === activity[0]?.course_id) ?? courses[0] ?? null;
  const recentAt = recent
    ? Math.max(
        ...activity.filter((a) => a.course_id === recent.id).map((a) => time(a.created_at)),
        0,
      )
    : 0;
  const practise = recent ? (practiseRows ?? []).find((a) => a.course_id === recent.id) : undefined;
  const practiseHref = recent
    ? practise
      ? artifactHref(practise.kind, practise.id)
      : `/predict/${recent.id}`
    : null;
  const otherCourses = courses.filter((c) => c.id !== recent?.id).slice(0, 4);
  const recentDocs = recent?.documents?.[0]?.count ?? 0;
  const lastOpened = lastStudiedLabel(recentAt);

  return (
    <>
      <GradientMesh />
      <div className={styles.wrap}>
        <header className={styles.header}>
          <div className={styles.headerInner}>
            <Link href="/library" className={styles.brand}>
              <Image
                src="/brand/lore-header-v2.png"
                alt="LoreBook"
                width={150}
                height={40}
                priority
                className={styles.logoImg}
              />
            </Link>
            <div className={styles.nav}>
              <CommandPaletteTrigger />
              <SoundToggle />
              <Button render={<Link href="/library" />} nativeButton={false} variant="ghost" size="sm">
                <Library size={14} />
                Library
              </Button>
              <Button render={<Link href="/settings" />} nativeButton={false} variant="ghost" size="sm">
                <Settings size={14} />
                Settings
              </Button>
              <form action={signOut}>
                <Button type="submit" variant="ghost" size="sm">
                  Sign out
                </Button>
              </form>
            </div>
          </div>
        </header>

        <main className={styles.main}>
          {recent ? (
            <section
              className={styles.continue}
              style={{ "--volume-accent": courseAccent(recent.id) } as CSSProperties}
              aria-labelledby="continue-heading"
            >
              <span className={styles.continueSpine} aria-hidden="true" />
              <div className={styles.continueBody}>
                <Eyebrow>Continue where you left off</Eyebrow>
                <h1 id="continue-heading" className={styles.continueTitle}>
                  {recent.name}
                </h1>
                <p className={styles.continueMeta}>
                  {recentDocs === 1 ? "1 document" : `${recentDocs} documents`}
                  {lastOpened ? <> · {lastOpened}</> : null}
                </p>
                <InkBar
                  value={masteryByCourse.get(recent.id) ?? null}
                  label={`${recent.name} mastery`}
                  showStage
                  className={styles.continueInk}
                />
                <div className={styles.continueActions}>
                  <Button
                    render={<Link href={`/chat/${recent.id}`} />}
                    nativeButton={false}
                    size="lg"
                    className={styles.primaryAction}
                  >
                    <MessageSquare size={16} />
                    Ask a question
                  </Button>
                  {practiseHref && (
                    <Link href={practiseHref} className={styles.secondaryAction}>
                      <Target size={14} aria-hidden="true" />
                      {practise
                        ? practise.kind === "quiz"
                          ? "Practise with a quiz"
                          : "Practise with flashcards"
                        : "Practise predicted questions"}
                    </Link>
                  )}
                </div>
              </div>
            </section>
          ) : (
            <section className={styles.continue} aria-labelledby="continue-heading">
              <span className={styles.continueSpine} aria-hidden="true" />
              <div className={styles.continueBody}>
                <Eyebrow>Your first volume</Eyebrow>
                <h1 id="continue-heading" className={styles.continueTitle}>
                  Nothing written yet.
                </h1>
                <p className={styles.continueMeta}>
                  Create a course in the library and drop in your slides or notes to start.
                </p>
                <div className={styles.continueActions}>
                  <Button
                    render={<Link href="/library" />}
                    nativeButton={false}
                    size="lg"
                    className={styles.primaryAction}
                  >
                    <Library size={16} />
                    Open the library
                  </Button>
                </div>
              </div>
            </section>
          )}

          {otherCourses.length > 0 && (
            <section className={styles.section} aria-labelledby="volumes-heading">
              <div className={styles.sectionHead}>
                <h2 id="volumes-heading" className={styles.sectionTitle}>
                  Other volumes
                </h2>
                <Link href="/library" className={styles.sectionLink}>
                  All volumes <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
              <ul className={styles.volumes}>
                {otherCourses.map((c) => (
                  <Volume
                    key={c.id}
                    as="li"
                    size="compact"
                    courseId={c.id}
                    name={c.name}
                    href={`/chat/${c.id}`}
                    documentCount={c.documents?.[0]?.count ?? 0}
                    mastery={masteryByCourse.get(c.id) ?? null}
                  />
                ))}
              </ul>
            </section>
          )}

          <section className={styles.section} aria-labelledby="ledger-heading">
            <div className={styles.sectionHead}>
              <h2 id="ledger-heading" className={styles.sectionTitle}>
                The ledger
              </h2>
            </div>

            <dl className={styles.stats}>
              <div className={styles.stat}>
                <dt className={styles.statLabel}>Streak</dt>
                <dd className={styles.statValue}>
                  <Flame size={16} aria-hidden="true" className={styles.statIcon} />
                  {streakData.current_streak}
                  <span className={styles.statUnit}>days</span>
                </dd>
                <dd className={styles.statSub}>longest {streakData.longest_streak}</dd>
              </div>
              <div className={styles.stat}>
                <dt className={styles.statLabel}>XP</dt>
                <dd className={styles.statValue}>
                  <Star size={16} aria-hidden="true" className={styles.statIcon} />
                  {streakData.xp}
                </dd>
                <dd className={styles.statSub}>quizzes, reels, reviews</dd>
              </div>
              <div className={styles.stat}>
                <dt className={styles.statLabel}>Cards due</dt>
                <dd className={styles.statValue}>{dueCards}</dd>
                <dd className={styles.statSub}>ready to review</dd>
              </div>
              <div className={styles.stat}>
                <dt className={styles.statLabel}>Material</dt>
                <dd className={styles.statValue}>
                  {docCount}
                  <span className={styles.statUnit}>docs</span>
                </dd>
                <dd className={styles.statSub}>{artCount} study artifacts</dd>
              </div>
            </dl>

            <div className={styles.charts}>
              <div className={styles.chartCard}>
                <h3 className={styles.chartLabel}>Quiz accuracy over time</h3>
                <AccuracyTrend attempts={attemptsData} />
              </div>
              <div className={styles.chartCard}>
                <h3 className={styles.chartLabel}>Concept mastery</h3>
                <MasteryBars rows={masteryData} />
              </div>
            </div>
          </section>
        </main>
      </div>
    </>
  );
}
