"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./play.module.css";

/**
 * "Sign up to keep your score": turns the anonymous guest into a real
 * account by adding an email. Same user id, so this game stays in their
 * history. Hidden for players who already have an account.
 */
export function SaveScore() {
  const supabase = useMemo(() => createClient(), []);
  const [anonymous, setAnonymous] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setAnonymous(data.user?.is_anonymous === true));
  }, [supabase]);

  if (!anonymous) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.updateUser(
      { email: email.trim() },
      { emailRedirectTo: `${window.location.origin}/auth/callback?redirectTo=/live` },
    );
    setBusy(false);
    if (err) setError(err.message);
    else setSent(true);
  }

  if (sent) {
    return (
      <p className={styles.saveDone} role="status">
        Check {email} for a link. Open it to finish your account and keep this score.
      </p>
    );
  }

  return (
    <form className={styles.save} onSubmit={save}>
      <p className={styles.saveTitle}>Sign up to keep your score</p>
      <p className={styles.fine}>Free. LoreBook also turns your notes into quizzes like this one.</p>
      <div className={styles.saveRow}>
        <label className="sr-only" htmlFor="save-email">
          Email
        </label>
        <input
          id="save-email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={styles.textInput}
          disabled={busy}
        />
        <button type="submit" className={styles.saveButton} disabled={busy}>
          {busy ? "Sending…" : "Save"}
        </button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
