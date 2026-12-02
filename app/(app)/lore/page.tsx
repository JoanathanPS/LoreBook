import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTemplate } from "@/lib/syllabus/templates";
import { loadLoreContext } from "@/lib/lore/groups";
import { PULSE_MIN_ASKERS, dropStreak, getTodayDrop, loadDoubts, loadPulse, loadShares } from "@/lib/lore/data";
import { CollegePrompt } from "@/components/lore/CollegePrompt";
import { DropCard } from "@/components/lore/DropCard";
import { ShareList } from "@/components/lore/ShareList";
import { Doubts } from "@/components/lore/Doubts";
import styles from "@/components/lore/lore.module.css";

export const metadata = { title: "The Lore" };

/**
 * The Lore: a course's shared memory at your college. Everyone taking the
 * same course code at the same college shares one feed: today's drop, what
 * the batch is asking, seniors' papers and notes, and doubts.
 */
export default async function LorePage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code: wanted } = await searchParams;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login?redirectTo=/lore");

  const ctx = await loadLoreContext(supabase, user.id);

  const intro = (
    <header className={styles.head}>
      <h1>The Lore</h1>
      <p className={styles.sub}>
        Your course&rsquo;s shared memory: everyone on the same course code at your college. Seniors&rsquo; papers,
        what the batch is stuck on, and a question a day.
      </p>
    </header>
  );

  if (!ctx.college) {
    return (
      <div className={styles.page}>
        {intro}
        <section className={`${styles.card} ${styles.empty}`}>
          <div className={styles.cardHead}>
            <h2>Which college are you at?</h2>
          </div>
          <p className={styles.note}>
            Your lore is the people on your course code at your college. Your college also shows on your profile;
            change it any time in Account.
          </p>
          <CollegePrompt />
        </section>
      </div>
    );
  }

  if (!ctx.groups.length) {
    return (
      <div className={styles.page}>
        {intro}
        <section className={`${styles.card} ${styles.empty}`}>
          <div className={styles.cardHead}>
            <h2>Link a course to its syllabus</h2>
          </div>
          <p className={styles.note}>
            The Lore groups people by course code, like CS3491. Open a course and pick its syllabus, or start a new
            course from its code.
          </p>
          <div className={styles.inline}>
            <Link href="/library" className={`${styles.btn} ${styles.primary}`}>
              Go to Library
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const group = ctx.groups.find((g) => g.code === wanted) ?? ctx.groups[0];
  const admin = createAdminClient();
  const template = await getTemplate(supabase, group.templateId);
  const [drop, streak, pulse, shares, doubts] = await Promise.all([
    template ? getTodayDrop(admin, template, user.id) : Promise.resolve(null),
    dropStreak(admin, user.id),
    template ? loadPulse(admin, group, template).catch(() => []) : Promise.resolve([]),
    loadShares(admin, group, user.id),
    loadDoubts(admin, group, user.id),
  ]);

  return (
    <div className={styles.page}>
      {intro}
      <nav className={styles.tabs} aria-label="Your courses">
        {ctx.groups.map((g) => (
          <Link
            key={g.code}
            href={`/lore?code=${encodeURIComponent(g.code)}`}
            className={styles.tab}
            data-active={g.code === group.code}
            aria-current={g.code === group.code ? "page" : undefined}
          >
            {g.code}
          </Link>
        ))}
      </nav>
      <p className={styles.sub} style={{ marginTop: "0.75rem" }}>
        {group.code} {group.title} · {group.college}
      </p>

      <div className={styles.grid}>
        <section className={styles.card} aria-labelledby="drop">
          <div className={styles.cardHead}>
            <h2 id="drop">Lore drop</h2>
            <span className={styles.meta}>Today</span>
          </div>
          {drop ? (
            <DropCard drop={drop} streak={streak} />
          ) : (
            <p className={styles.note}>Today&rsquo;s drop couldn&rsquo;t be written. Check back in a bit.</p>
          )}
        </section>

        <section className={styles.card} aria-labelledby="pulse">
          <div className={styles.cardHead}>
            <h2 id="pulse">Batch pulse</h2>
            <span className={styles.meta}>This week</span>
          </div>
          {pulse.length ? (
            <ul className={styles.pulse}>
              {pulse.map((p) => (
                <li key={p.topic} className={styles.pulseRow}>
                  <span className={styles.pulseTopic}>{p.topic}</span>
                  <span className={styles.pulseCount}>{p.askers} asked</span>
                  <span className={styles.pulseUnit}>{p.unit}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.note}>
              What your batch keeps asking about shows here once {PULSE_MIN_ASKERS} or more classmates ask about the
              same topic. Only counts, never names or questions.
            </p>
          )}
        </section>

        <section className={`${styles.card} ${styles.wide}`} aria-labelledby="seniors">
          <div className={styles.cardHead}>
            <h2 id="seniors">Seniors&rsquo; lore</h2>
            <span className={styles.meta}>{shares.length} shared</span>
          </div>
          {shares.length ? (
            <ShareList shares={shares} />
          ) : (
            <p className={styles.note}>
              Nothing shared yet. Past papers you add to a {group.code} course are shared here automatically; share
              notes from the course page.
            </p>
          )}
        </section>

        <section className={`${styles.card} ${styles.wide}`} aria-labelledby="doubts">
          <div className={styles.cardHead}>
            <h2 id="doubts">Doubts</h2>
            <span className={styles.meta}>Verified answers earn karma</span>
          </div>
          <Doubts code={group.code} doubts={doubts} />
        </section>
      </div>
    </div>
  );
}
