import Link from "next/link";
import { GradientMesh } from "@/components/marketing/GradientMesh";
import { ResetPasswordCard } from "@/components/auth/ResetPasswordCard";
import { createClient } from "@/lib/supabase/server";
import styles from "@/components/auth/AuthCard.module.css";

export const metadata = { title: "Set a new password" };

/** Where the reset email lands (after /auth/confirm verifies it and signs the user in). */
export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <>
      <GradientMesh />
      {user ? (
        <ResetPasswordCard email={user.email ?? null} />
      ) : (
        <div className={styles.wrap}>
          <div className={styles.card}>
            <div className={styles.header}>
              <span className={styles.title}>This reset link has expired</span>
              <span className={styles.subtitle}>Links work once and only for a short while. Ask for a new one.</span>
            </div>
            <Link href="/forgot-password" className={styles.notice} style={{ textAlign: "center" }}>
              Send me a new link
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
