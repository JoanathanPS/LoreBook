import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { currentSemester, loadWrapped } from "@/lib/social/load";
import { ShareImageButton } from "@/components/social/ShareImageButton";
import social from "@/components/social/social.module.css";
import styles from "../page.module.css";

export const metadata: Metadata = { title: "Study Wrapped · LoreBook" };

/** "Your semester in LoreBook": numbers + a story image to share. */
export default async function WrappedPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const all = (await searchParams).all === "1";
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login?redirectTo=/settings/wrapped");

  const sem = currentSemester();
  const w = await loadWrapped(supabase, all ? new Date(Date.UTC(2020, 0, 1)) : sem.from, sem.to);

  const tiles: [string, string][] = w
    ? [
        [String(w.active_days), w.active_days === 1 ? "day studied" : "days studied"],
        [String(w.questions_asked), "questions asked"],
        [String(w.quizzes), w.quiz_avg !== null ? `quizzes · ${w.quiz_avg}% average` : "quizzes taken"],
        [String(w.uploads), "notes uploaded"],
        [String(w.flashcards), "flashcards made"],
        [String(w.answers_graded), "answers graded"],
        [String(w.live_games), "live quizzes played"],
        [String(w.longest_streak), "day best streak"],
        [w.karma.toLocaleString("en-IN"), "karma"],
        [String(w.friends), w.friends === 1 ? "friend" : "friends"],
      ]
    : [];

  return (
    <div className={styles.wrap}>
      <main className={styles.main}>
        <Link href="/settings#share" className={social.ghost} style={{ justifySelf: "start" }}>
          <ArrowLeft size={15} />
          Account
        </Link>
        <div className={styles.heading}>
          <span className={styles.eyebrow}>{all ? "All time" : sem.label}</span>
          <h1 className={styles.title}>Study Wrapped.</h1>
        </div>

        <div className={social.actions}>
          <Link className={social.ghost} href="/settings/wrapped" aria-current={!all ? "page" : undefined}>
            This semester
          </Link>
          <Link className={social.ghost} href="/settings/wrapped?all=1" aria-current={all ? "page" : undefined}>
            All time
          </Link>
        </div>

        {!w ? (
          <p className={social.desc}>Couldn&rsquo;t load your numbers. Try again in a bit.</p>
        ) : (
          <>
            {w.top_course && (
              <div className={styles.card}>
                <span className={social.sectionLabel}>Most studied</span>
                <strong style={{ fontSize: "1.75rem", color: "var(--primary)" }}>{w.top_course}</strong>
              </div>
            )}
            <div className={social.bigStats}>
              {tiles.map(([n, label]) => (
                <div key={label} className={social.bigStat}>
                  <strong>{n}</strong>
                  <span className={social.hint}>{label}</span>
                </div>
              ))}
            </div>
            <ShareImageButton
              src={all ? "/api/share/wrapped?all=1" : "/api/share/wrapped"}
              filename="lorebook-wrapped.png"
              card="wrapped"
              label="Share as story image"
            />
          </>
        )}
      </main>
    </div>
  );
}
