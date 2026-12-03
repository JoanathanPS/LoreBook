"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { setNewPassword, type AuthState } from "@/lib/actions/auth";
import { PASSWORD_LABELS, passwordScore } from "@/lib/auth/password";
import { Lockup } from "@/components/brand/Logo";
import styles from "./AuthCard.module.css";

const initial: AuthState = { error: null };

/** Set a new password after following the reset link (which already signed the user in). */
export function ResetPasswordCard({ email }: { email: string | null }) {
  const [state, action, pending] = useActionState(setNewPassword, initial);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const score = passwordScore(password);
  const mismatch = confirm.length > 0 && confirm !== password;

  return (
    <div className={styles.wrap}>
      <div className={styles.card}>
        <div className={styles.header}>
          <Link href="/" className={styles.brandLogo}>
            <Lockup className={styles.lockup} />
          </Link>
          <span className={styles.subtitle}>
            Set a new password{email ? ` for ${email}` : ""}. You&rsquo;ll go straight to your courses after.
          </span>
        </div>
        <form action={action} className={styles.form}>
          <div className={styles.field}>
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby="password-strength"
            />
            <div className={styles.meter} aria-hidden>
              {[1, 2, 3, 4].map((i) => (
                <span key={i} data-on={password.length > 0 && score >= i} data-score={score} />
              ))}
            </div>
            <span id="password-strength" className={styles.hint}>
              {password ? PASSWORD_LABELS[score] : "At least 8 characters, mixing letters, numbers or symbols."}
            </span>
          </div>
          <div className={styles.field}>
            <Label htmlFor="confirm-password">Confirm password</Label>
            <Input
              id="confirm-password"
              name="confirm"
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-invalid={mismatch}
            />
            {mismatch && <span className={styles.hint}>Doesn&rsquo;t match yet.</span>}
          </div>
          {state.error && <p className={styles.error}>{state.error}</p>}
          <Button type="submit" disabled={pending || score < 2 || mismatch} className="w-full">
            {pending ? "Saving…" : "Save and continue"}
          </Button>
        </form>
      </div>
    </div>
  );
}
