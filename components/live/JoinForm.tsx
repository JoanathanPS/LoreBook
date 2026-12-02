"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { BrandMark } from "./BrandMark";
import styles from "./play.module.css";

/** PIN + nickname. Signs in anonymously if there's no session yet. */
export function JoinForm({ initialPin }: { initialPin: string }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [pin, setPin] = useState(initialPin);
  const [nickname, setNickname] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    const cleanPin = pin.replace(/\D/g, "");
    if (cleanPin.length !== 6) {
      setError("The PIN is the 6-digit number on the screen.");
      return;
    }
    if (!nickname.trim()) {
      setError("Pick a nickname.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) {
        const { error: anonError } = await supabase.auth.signInAnonymously();
        if (anonError) {
          throw new Error(
            /disabled/i.test(anonError.message)
              ? "Guest play isn't switched on yet. Ask the host to sign in to LoreBook to play."
              : anonError.message,
          );
        }
      }
      const { data, error: joinError } = await supabase.rpc("join_live_game", {
        p_pin: cleanPin,
        p_nickname: nickname.trim(),
      });
      if (joinError) throw new Error(joinError.message);
      const res = data as { game_id: string };
      router.push(`/play/${res.game_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't join.");
      setBusy(false);
    }
  }

  return (
    <main className={styles.screen}>
      <form className={styles.joinCard} onSubmit={join}>
        <BrandMark />
        <h1 className={styles.joinTitle}>Join a live quiz</h1>
        <label className={styles.joinField}>
          <span>Game PIN</span>
          <input
            inputMode="numeric"
            autoComplete="off"
            pattern="[0-9 ]*"
            maxLength={7}
            placeholder="123 456"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/[^\d ]/g, ""))}
            className={styles.pinInput}
            disabled={busy}
            required
          />
        </label>
        <label className={styles.joinField}>
          <span>Nickname</span>
          <input
            autoComplete="nickname"
            maxLength={20}
            placeholder="Your name, or what your teacher asked for"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            className={styles.textInput}
            disabled={busy}
            required
          />
        </label>
        {error && (
          <p className={styles.error} role="alert">
            {error}
            {/sign in/i.test(error) && (
              <>
                {" "}
                <a href={`/login?redirectTo=${encodeURIComponent(`/play?pin=${pin.replace(/\D/g, "")}`)}`}>Sign in</a>
              </>
            )}
          </p>
        )}
        <button type="submit" className={styles.joinButton} disabled={busy}>
          {busy ? "Joining…" : "Join"}
        </button>
        <p className={styles.fine}>No account needed. Your nickname and answers are shown to the host.</p>
      </form>
    </main>
  );
}
