import { redirect } from "next/navigation";
import { UserCheck, Volume2 } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { SoundToggle } from "@/components/audio/SoundToggle";
import { DeleteAccountModal } from "@/components/settings/DeleteAccountModal";
import { ProfileCard } from "@/components/social/ProfileCard";
import { FriendsCard } from "@/components/social/FriendsCard";
import { InviteCard, ShareCard } from "@/components/social/InviteCard";
import { LeaderboardCard } from "@/components/social/LeaderboardCard";
import { loadBoards, loadSocial, suggestUsername } from "@/lib/social/load";
import { SITE_URL } from "@/lib/site";
import styles from "./page.module.css";

export default async function SettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const [social, boards, { data: courseRows }] = await Promise.all([
    loadSocial(supabase, user.id),
    loadBoards(supabase),
    supabase.from("courses").select("id, name").eq("user_id", user.id).order("created_at", { ascending: false }),
  ]);
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const metaName = typeof meta.full_name === "string" ? meta.full_name : typeof meta.name === "string" ? meta.name : "";
  const metaCollege = typeof meta.institution === "string" ? meta.institution.slice(0, 80) : "";

  const provider = user.app_metadata?.provider ?? "email";
  const createdDate = user.created_at
    ? new Date(user.created_at).toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : "Unknown";

  return (
    <>
      <div className={styles.wrap}>

        <main className={styles.main}>
          <div className={styles.heading}>
            <span className={styles.eyebrow}>Preferences &amp; Profile</span>
            <h1 className={styles.title}>Account settings.</h1>
          </div>

          <div className={styles.card}>
            <div className={styles.cardTitle}>
              <UserCheck size={18} className="text-primary" />
              <span>Profile Information</span>
            </div>

            <div className={styles.infoGrid}>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Email</span>
                <span className={styles.infoValue}>{user.email ?? "No email"}</span>
              </div>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Sign-in Provider</span>
                <span className={styles.infoValue} style={{ textTransform: "capitalize" }}>
                  {provider}
                </span>
              </div>
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>Member Since</span>
                <span className={styles.infoValue}>{createdDate}</span>
              </div>
            </div>
          </div>

          {social.profile && (
            <>
              <ProfileCard
                profile={social.profile}
                suggestedUsername={suggestUsername(metaName, user.email ?? null)}
                suggestedName={metaName.slice(0, 40)}
                suggestedCollege={metaCollege}
                cardClass={styles.card}
                titleClass={styles.cardTitle}
              />
              <FriendsCard
                friends={social.friends}
                username={social.profile.username}
                siteUrl={SITE_URL}
                cardClass={styles.card}
                titleClass={styles.cardTitle}
              />
              <InviteCard
                referralUrl={`${SITE_URL}/r/${social.profile.referral_code}`}
                invited={social.invited}
                bonusUntil={social.profile.quota_bonus_until}
                badges={social.profile.badges}
                cardClass={styles.card}
                titleClass={styles.cardTitle}
              />
              <LeaderboardCard
                boards={boards}
                hasCollege={!!social.profile.college}
                cardClass={styles.card}
                titleClass={styles.cardTitle}
              />
              <ShareCard
                streak={social.streak.current}
                longest={social.streak.longest}
                courses={(courseRows ?? []) as { id: string; name: string }[]}
                cardClass={styles.card}
                titleClass={styles.cardTitle}
              />
            </>
          )}

          <div className={styles.card}>
            <div className={styles.cardTitle}>
              <Volume2 size={18} className="text-primary" />
              <span>Audio &amp; Feedback</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <p style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--foreground)" }}>
                  Sound Effects
                </p>
                <p style={{ fontSize: "0.8125rem", color: "var(--muted-foreground)" }}>
                  Toggle ambient audio and synthesized UI sounds during card flips and study sessions.
                </p>
              </div>
              <SoundToggle />
            </div>
          </div>

          <DeleteAccountModal userEmail={user.email ?? "your account"} />
        </main>
      </div>
    </>
  );
}
