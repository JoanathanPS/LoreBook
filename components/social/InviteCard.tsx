"use client";

import { useState } from "react";
import Link from "next/link";
import { Award, Flame, Gift, Sparkles } from "lucide-react";
import { CopyLink } from "./CopyLink";
import { ShareImageButton } from "./ShareImageButton";
import styles from "./social.module.css";

const BADGE_NAMES: Record<string, string> = {
  inviter: "Inviter",
  invited: "Joined by invite",
};

export function InviteCard({
  referralUrl,
  invited,
  bonusUntil,
  badges,
  cardClass,
  titleClass,
}: {
  referralUrl: string;
  invited: number;
  bonusUntil: string | null;
  badges: string[];
  cardClass: string;
  titleClass: string;
}) {
  const active = bonusUntil && new Date(bonusUntil).getTime() > Date.now();
  const until = active
    ? new Date(bonusUntil).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
    : null;

  return (
    <section className={cardClass} id="invite">
      <div className={titleClass}>
        <Gift size={18} className="text-primary" />
        <span>Invite friends</span>
      </div>
      <p className={styles.desc}>
        When a classmate signs up with your link, you both get <strong>50% more AI use</strong> (chat, quizzes,
        grading) for 30 days. Each invite adds another 30 days.
      </p>
      <CopyLink
        url={referralUrl}
        shareText="I study with LoreBook: chat with your own notes, cited to the page. Join with my link and we both get extra AI use."
        event="referral_link_shared"
      />
      <div className={styles.stats}>
        <div className={styles.stat}>
          <span className={styles.statNum}>{invited}</span>
          <span className={styles.hint}>joined with your link</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNum}>{until ?? "—"}</span>
          <span className={styles.hint}>{until ? "bonus active until" : "no bonus active"}</span>
        </div>
      </div>
      {badges.length > 0 && (
        <div className={styles.badges}>
          {badges.map((b) => (
            <span key={b} className={styles.badge}>
              <Award size={13} aria-hidden />
              {BADGE_NAMES[b] ?? b}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

/** Story images: streak, a course forecast, and Study Wrapped. */
export function ShareCard({
  streak,
  longest,
  courses,
  cardClass,
  titleClass,
}: {
  streak: number;
  longest: number;
  courses: { id: string; name: string }[];
  cardClass: string;
  titleClass: string;
}) {
  const [courseId, setCourseId] = useState(courses[0]?.id ?? "");

  return (
    <section className={cardClass} id="share">
      <div className={titleClass}>
        <Flame size={18} className="text-primary" />
        <span>Share to your story</span>
      </div>
      <div className={styles.stats}>
        <div className={styles.stat}>
          <span className={styles.statNum}>{streak}</span>
          <span className={styles.hint}>day streak</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statNum}>{longest}</span>
          <span className={styles.hint}>longest</span>
        </div>
      </div>
      <p className={styles.desc}>Story-sized images (1080×1920) for Instagram or WhatsApp status.</p>
      <div className={styles.section}>
        <span className={styles.sectionLabel}>Streak</span>
        <ShareImageButton src="/api/share/streak" filename={`lorebook-streak-${streak}.png`} card="streak" />
      </div>
      {courses.length > 0 && (
        <div className={styles.section}>
          <span className={styles.sectionLabel}>Exam forecast</span>
          <div className={styles.actions}>
            <select
              className={styles.select}
              style={{ width: "auto", maxWidth: "100%" }}
              value={courseId}
              onChange={(e) => setCourseId(e.target.value)}
              aria-label="Course"
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <ShareImageButton
              src={`/api/share/forecast/${courseId}`}
              filename="lorebook-forecast.png"
              card="forecast"
              label="Forecast image"
            />
          </div>
        </div>
      )}
      <div className={styles.section}>
        <span className={styles.sectionLabel}>Study Wrapped</span>
        <div className={styles.actions}>
          <Link className={styles.ghost} href="/settings/wrapped">
            <Sparkles size={15} />
            Your semester in LoreBook
          </Link>
        </div>
      </div>
    </section>
  );
}
