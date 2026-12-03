"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { joinClass, type JoinClassState } from "@/lib/actions/teacher";
import styles from "./class.module.css";

export function JoinClassForm({ code, roster }: { code: string; roster: { id: string; name: string }[] | null }) {
  const [state, action, pending] = useActionState<JoinClassState, FormData>(joinClass, { error: null });
  const needsName = roster !== null;

  return (
    <form action={action} className={styles.joinForm}>
      <input type="hidden" name="code" value={code} />
      {needsName && (
        <label className={styles.field}>
          Pick your name
          <select name="rosterId" required defaultValue="">
            <option value="" disabled>
              {roster.length ? "Your name on the class list" : "Everyone on the list has joined"}
            </option>
            {roster.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Button type="submit" disabled={pending || (needsName && !roster.length)}>
        {pending ? "Joining…" : "Join class"}
      </Button>
      {needsName && <p className={styles.muted}>Name not there? Ask your teacher to add it.</p>}
      {state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}
