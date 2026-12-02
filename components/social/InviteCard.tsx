"use client";

import { useState } from "react";
import { Award, Download, Flame, Gift } from "lucide-react";
import { track } from "@/lib/analytics/track";
import { CopyLink } from "./CopyLink";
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

/** Builds the streak story image and hands it to the phone's share sheet (or downloads it). */
export function StreakShareCard({
  streak,
  longest,
  cardClass,
  titleClass,
}: {
  streak: number;
  longest: number;
  cardClass: string;
  titleClass: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function share() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/share/streak", { cache: "no-store" });
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      const file = new File([blob], `lorebook-streak-${streak}.png`, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: "My LoreBook streak" });
          track("share_card_shared", { card: "streak", via: "share", streak });
        } catch {
          // Cancelled.
        }
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        track("share_card_shared", { card: "streak", via: "download", streak });
      }
    } catch {
      setErr("Couldn't make the image. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={cardClass} id="share">
      <div className={titleClass}>
        <Flame size={18} className="text-primary" />
        <span>Share your streak</span>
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
      <p className={styles.desc}>A story-sized image (1080×1920) for Instagram or WhatsApp status.</p>
      <div className={styles.actions}>
        <button type="button" className={styles.btn} onClick={share} disabled={busy}>
          <Download size={16} />
          {busy ? "Making image…" : "Get story image"}
        </button>
        {err && <span className={styles.err}>{err}</span>}
      </div>
    </section>
  );
}
