import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Award, Flame, Sparkles, Trophy, Users } from "lucide-react";
import { BrandMark } from "@/components/brand/Logo";
import { AddFriendButton } from "@/components/social/AddFriendButton";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { BADGE_NAMES, USERNAME_RE, loadPublicProfile } from "@/lib/social/public-profile";
import styles from "@/components/social/social.module.css";

type Props = { params: Promise<{ username: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const username = (await params).username.toLowerCase();
  return {
    title: `@${username} · LoreBook`,
    description: `@${username}'s study streak and karma on LoreBook.`,
    robots: { index: false },
  };
}

/** Profile page: public profiles for everyone, friends-only ones for friends. */
export default async function ProfilePage({ params }: Props) {
  const username = (await params).username.toLowerCase();
  if (!USERNAME_RE.test(username)) notFound();

  const supabase = await createClient();
  const [profile, user] = await Promise.all([loadPublicProfile(supabase, username), getSessionUser(supabase)]);

  const shell: React.CSSProperties = {
    minHeight: "100dvh",
    display: "grid",
    placeItems: "center",
    padding: "2rem 1.25rem",
  };
  const card: React.CSSProperties = {
    width: "100%",
    maxWidth: "30rem",
    display: "grid",
    gap: "1.25rem",
    padding: "2rem 1.5rem",
    borderRadius: "var(--radius-2xl)",
    border: "1px solid var(--border)",
    background: "var(--card)",
  };

  if (!profile) {
    return (
      <main style={shell}>
        <div style={{ ...card, justifyItems: "center", textAlign: "center" }}>
          <BrandMark size={34} />
          <h1 style={{ fontSize: "1.35rem", fontWeight: 700 }}>@{username}</h1>
          <p className={styles.desc}>
            This profile is private or doesn&rsquo;t exist. If you know them, add them as a friend to see their streak.
          </p>
          <Link className={styles.btn} href={user ? `/f/${username}` : `/login?mode=signup&redirectTo=/f/${username}`}>
            {user ? "Add as friend" : "Join LoreBook"}
          </Link>
        </div>
      </main>
    );
  }

  const name = profile.display_name || `@${profile.username}`;
  const since = new Date(profile.member_since).toLocaleDateString("en-IN", { month: "short", year: "numeric" });

  return (
    <main style={shell}>
      <div style={card}>
        <Link href="/" aria-label="LoreBook home" style={{ justifySelf: "start" }}>
          <BrandMark size={28} />
        </Link>
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <span className={styles.avatar} style={{ width: "4rem", height: "4rem", fontSize: "1.5rem" }} aria-hidden>
            {name.replace("@", "").slice(0, 1)}
          </span>
          <div style={{ display: "grid", gap: "0.15rem", minWidth: 0 }}>
            <h1 style={{ fontSize: "1.5rem", fontWeight: 700, lineHeight: 1.2 }}>{name}</h1>
            <p className={styles.meta}>
              @{profile.username}
              {profile.college ? ` · ${profile.college}` : ""}
            </p>
            <p className={styles.hint}>On LoreBook since {since}</p>
          </div>
        </div>

        <div className={styles.bigStats}>
          <div className={styles.bigStat}>
            <span className={styles.hint} style={{ display: "flex", gap: 4, alignItems: "center" }}>
              <Flame size={14} color="var(--primary)" aria-hidden /> Streak
            </span>
            <strong>{profile.current_streak}</strong>
            <span className={styles.hint}>best {profile.longest_streak} days</span>
          </div>
          <div className={styles.bigStat}>
            <span className={styles.hint} style={{ display: "flex", gap: 4, alignItems: "center" }}>
              <Trophy size={14} color="var(--primary)" aria-hidden /> Karma
            </span>
            <strong>{profile.karma.toLocaleString("en-IN")}</strong>
          </div>
          <div className={styles.bigStat}>
            <span className={styles.hint} style={{ display: "flex", gap: 4, alignItems: "center" }}>
              <Users size={14} color="var(--primary)" aria-hidden /> Invited
            </span>
            <strong>{profile.invited}</strong>
          </div>
        </div>

        {profile.badges.length > 0 && (
          <div className={styles.badges}>
            {profile.badges.map((b) => (
              <span key={b} className={styles.badge}>
                <Award size={13} aria-hidden />
                {BADGE_NAMES[b] ?? b}
              </span>
            ))}
          </div>
        )}

        <div className={styles.actions}>
          {profile.relation === "self" ? (
            <>
              <Link className={styles.btn} href="/settings#profile">
                Edit profile
              </Link>
              <Link className={styles.ghost} href="/settings/wrapped">
                <Sparkles size={15} />
                Study Wrapped
              </Link>
            </>
          ) : profile.relation === "friend" ? (
            <span className={styles.ok}>You&rsquo;re friends</span>
          ) : user ? (
            <AddFriendButton username={profile.username} />
          ) : (
            <Link className={styles.btn} href={`/login?mode=signup&redirectTo=/f/${profile.username}`}>
              Join LoreBook to add {name}
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
