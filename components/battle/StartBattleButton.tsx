"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Swords } from "lucide-react";
import styles from "@/app/(app)/battle/page.module.css";

/** Creates a battle on this quiz and opens it, where the share link lives. */
export function StartBattleButton({ quizId, courseId }: { quizId: string; courseId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/battle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quizId, courseId }),
      });
      const body = (await res.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (!res.ok || !body?.id) throw new Error(body?.error ?? "Couldn't start the battle.");
      router.push(`/battle/${body.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't start the battle.");
      setBusy(false);
    }
  }

  return (
    <span className={styles.startWrap}>
      <button type="button" className={styles.start} onClick={start} disabled={busy}>
        <Swords size={15} /> {busy ? "Starting" : "Challenge a friend"}
      </button>
      {error && <span className={styles.error}>{error}</span>}
    </span>
  );
}
