"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestPasswordReset, type ResetState } from "@/lib/actions/auth";
import { Lockup } from "@/components/brand/Logo";
import styles from "./AuthCard.module.css";

const initial: ResetState = { error: null };

export function ForgotPasswordCard() {
  const [state, action, pending] = useActionState(requestPasswordReset, initial);
  return (
    <div className={styles.wrap}>
      <Link href="/login" className={styles.backLink}>
        ← Back to sign in
      </Link>
      <div className={styles.card}>
        <div className={styles.header}>
          <Link href="/" className={styles.brandLogo}>
            <Lockup className={styles.lockup} />
          </Link>
          <span className={styles.subtitle}>Forgot your password? We&rsquo;ll email you a link to set a new one.</span>
        </div>
        {state.sent ? (
          <p className={styles.notice} role="status">
            If that email has a LoreBook account, a reset link is on its way. Check your inbox and spam. The link
            works once.
          </p>
        ) : (
          <form action={action} className={styles.form}>
            <div className={styles.field}>
              <Label htmlFor="reset-email">Email</Label>
              <Input id="reset-email" name="email" type="email" autoComplete="email" required />
            </div>
            {state.error && <p className={styles.error}>{state.error}</p>}
            <Button type="submit" disabled={pending} className="w-full">
              {pending ? "Sending…" : "Send reset link"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
