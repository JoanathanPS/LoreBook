import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandMark } from "@/components/brand/Logo";
import { AddFriendButton } from "@/components/social/AddFriendButton";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import styles from "@/components/social/social.module.css";

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

export const metadata: Metadata = {
  title: "Add a friend · LoreBook",
  robots: { index: false },
};

/** Friend link / QR target: lorebook.joanathan.in/f/<username>. */
export default async function FriendLinkPage({ params }: { params: Promise<{ username: string }> }) {
  const username = (await params).username.toLowerCase();
  if (!USERNAME_RE.test(username)) notFound();

  const supabase = await createClient();
  const [{ data: card }, user] = await Promise.all([
    supabase
      .rpc("profile_card", { p_username: username })
      .maybeSingle<{ username: string; display_name: string | null; college: string | null }>(),
    getSessionUser(supabase),
  ]);
  if (!card) notFound();

  const name = card.display_name || `@${card.username}`;

  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        padding: "2rem 1.25rem",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: "24rem",
          display: "grid",
          gap: "1.25rem",
          justifyItems: "center",
          textAlign: "center",
          padding: "2rem 1.5rem",
          borderRadius: "var(--radius-2xl)",
          border: "1px solid var(--border)",
          background: "var(--card)",
        }}
      >
        <BrandMark size={34} />
        <span className={styles.avatar} style={{ width: "4rem", height: "4rem", fontSize: "1.5rem" }} aria-hidden>
          {name.replace("@", "").slice(0, 1)}
        </span>
        <div style={{ display: "grid", gap: "0.25rem" }}>
          <h1 style={{ fontSize: "1.5rem", fontWeight: 700 }}>{name}</h1>
          <p className={styles.desc}>
            @{card.username}
            {card.college ? ` · ${card.college}` : ""}
          </p>
        </div>
        {user ? (
          <AddFriendButton username={card.username} />
        ) : (
          <>
            <p className={styles.desc}>
              {name} studies on LoreBook. Sign up to add them as a friend and keep each other&rsquo;s streak going.
            </p>
            <Link className={styles.btn} href={`/login?mode=signup&redirectTo=/f/${card.username}`}>
              Sign up to add {name}
            </Link>
            <Link className={styles.hint} href={`/login?redirectTo=/f/${card.username}`}>
              I have an account
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
