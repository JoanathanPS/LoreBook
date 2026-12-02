"use client";

import { useState } from "react";
import Link from "next/link";
import { Flame, Trophy } from "lucide-react";
import type { Boards } from "@/lib/social/load";
import styles from "./social.module.css";

type Tab = "friends" | "college" | "colleges";

const TABS: { key: Tab; label: string }[] = [
  { key: "friends", label: "Friends" },
  { key: "college", label: "My college" },
  { key: "colleges", label: "Colleges" },
];

export function LeaderboardCard({
  boards,
  hasCollege,
  cardClass,
  titleClass,
}: {
  boards: Boards;
  hasCollege: boolean;
  cardClass: string;
  titleClass: string;
}) {
  const [tab, setTab] = useState<Tab>("friends");
  const people = tab === "friends" ? boards.friends : boards.college;

  return (
    <section className={cardClass} id="leaderboard">
      <div className={titleClass}>
        <Trophy size={18} className="text-primary" />
        <span>Leaderboard</span>
      </div>
      <p className={styles.desc}>
        Karma = study XP + 25 per day of your best streak + 100 per friend you invite.
      </p>
      <div className={styles.tabs} role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={styles.tab}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "colleges" ? (
        boards.colleges.length === 0 ? (
          <p className={styles.desc}>No colleges yet. Add yours in your profile.</p>
        ) : (
          <ol className={styles.list}>
            {boards.colleges.map((c) => (
              <li key={c.college} className={styles.person} data-me={c.is_mine || undefined}>
                <span className={styles.rank}>{c.rank}</span>
                <span className={styles.who}>
                  <span className={styles.name}>{c.college}</span>
                  <span className={styles.meta}>
                    {c.members} {c.members === 1 ? "student" : "students"} · {c.invites} invited
                  </span>
                </span>
                <span className={styles.karma}>{c.karma.toLocaleString("en-IN")}</span>
              </li>
            ))}
          </ol>
        )
      ) : tab === "college" && !hasCollege ? (
        <p className={styles.desc}>Add your college in your profile to see who&rsquo;s top there.</p>
      ) : people.length <= 1 && tab === "friends" && people.every((p) => p.is_me) ? (
        <>
          <Board rows={people} />
          <p className={styles.desc}>Add friends to race them.</p>
        </>
      ) : (
        <Board rows={people} />
      )}
    </section>
  );
}

function Board({ rows }: { rows: Boards["friends"] }) {
  if (rows.length === 0) return <p className={styles.desc}>Save a username to join the leaderboard.</p>;
  return (
    <ol className={styles.list}>
      {rows.map((r) => (
        <li key={r.user_id} className={styles.person} data-me={r.is_me || undefined}>
          <span className={styles.rank}>{r.rank}</span>
          <span className={styles.who}>
            <Link href={`/u/${r.username}`} className={styles.name}>
              {r.display_name || `@${r.username}`}
              {r.is_me ? " (you)" : ""}
            </Link>
            <span className={styles.meta}>@{r.username}</span>
          </span>
          {r.current_streak !== null && r.current_streak > 0 && (
            <span className={styles.streak} title="Day streak">
              <Flame size={14} color="var(--primary)" aria-hidden />
              {r.current_streak}
            </span>
          )}
          <span className={styles.karma}>{r.karma.toLocaleString("en-IN")}</span>
        </li>
      ))}
    </ol>
  );
}
