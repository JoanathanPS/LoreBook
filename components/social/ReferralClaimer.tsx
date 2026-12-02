"use client";

import { useEffect, useState } from "react";
import { track } from "@/lib/analytics/track";
import styles from "./social.module.css";

/** If this browser arrived through an invite link, claim it once signed in. */
export function ReferralClaimer() {
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!document.cookie.split("; ").some((c) => c.startsWith("lb_ref="))) return;
    fetch("/api/referral/claim", { method: "POST" })
      .then((r) => r.json())
      .then(({ status }: { status: string }) => {
        if (status === "claimed") {
          track("referral_claimed");
          setToast("You joined with a friend's invite: you both get 50% more AI use for 30 days.");
          setTimeout(() => setToast(null), 7000);
        }
      })
      .catch(() => {});
  }, []);

  if (!toast) return null;
  return (
    <div className={styles.toast} role="status">
      {toast}
    </div>
  );
}
