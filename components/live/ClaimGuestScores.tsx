"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import styles from "./live.module.css";

export const CLAIM_KEY = "lorebook:live-claim";

/**
 * After a guest signs in to their existing account, moves the games they
 * just played as a guest onto it (token saved by SaveScore).
 */
export function ClaimGuestScores() {
  const router = useRouter();
  const [moved, setMoved] = useState<number | null>(null);

  useEffect(() => {
    const token = localStorage.getItem(CLAIM_KEY);
    if (!token) return;
    void createClient()
      .rpc("claim_live_guest", { p_token: token })
      .then(({ data, error }) => {
        if (error) {
          console.error("[live] claim failed", error.message);
          return;
        }
        localStorage.removeItem(CLAIM_KEY);
        const n = (data as number) ?? 0;
        if (n > 0) {
          setMoved(n);
          router.refresh();
        }
      });
  }, [router]);

  if (!moved) return null;
  return (
    <p className={styles.notice} role="status">
      Your guest score is saved to this account ({moved} {moved === 1 ? "game" : "games"}).
    </p>
  );
}
