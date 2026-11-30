import { redirect } from "next/navigation";
import { UserCheck, Volume2 } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { SoundToggle } from "@/components/audio/SoundToggle";
import { DeleteAccountModal } from "@/components/settings/DeleteAccountModal";
import styles from "./page.module.css";

export default async function SettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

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
