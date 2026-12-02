"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setLoreCollege } from "@/lib/actions/lore";
import { suggestColleges } from "@/lib/actions/social";
import styles from "./lore.module.css";

/** Asks for the student's college once; it joins them to their batch's lore. */
export function CollegePrompt() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const q = value.trim();
    if (q.length < 2) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(() => void suggestColleges(q).then(setSuggestions).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [value]);

  return (
    <form
      className={styles.inline}
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await setLoreCollege(value);
          if (res.error) setError(res.error);
          else router.refresh();
        });
      }}
    >
      <input
        className={styles.field}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Your college, e.g. SSN College of Engineering"
        aria-label="Your college"
        list="lore-colleges"
        required
      />
      <datalist id="lore-colleges">
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <button type="submit" className={`${styles.btn} ${styles.primary}`} disabled={pending}>
        Join my batch
      </button>
      {error && <p className={styles.error}>{error}</p>}
    </form>
  );
}
