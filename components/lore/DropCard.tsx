"use client";

import { useState, useTransition } from "react";
import { answerDrop } from "@/lib/actions/lore";
import type { LoreDrop } from "@/lib/lore/data";
import styles from "./lore.module.css";

/** Today's 5-second question. Answer once; the right option and why show after. */
export function DropCard({ drop, streak }: { drop: LoreDrop; streak: number }) {
  const [choice, setChoice] = useState<number | null>(drop.myChoice);
  const [answer, setAnswer] = useState<number | null>(drop.answerIndex);
  const [explanation, setExplanation] = useState<string | null>(drop.explanation);
  const [days, setDays] = useState(streak);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const done = answer !== null;

  function pick(i: number) {
    start(async () => {
      setChoice(i);
      const res = await answerDrop(drop.id, i);
      if (res.error) {
        setError(res.error);
        setChoice(null);
        return;
      }
      setAnswer(res.answerIndex ?? null);
      setExplanation(res.explanation ?? null);
      // The streak counted up to yesterday; today's answer extends it.
      if (drop.myChoice === null) setDays(streak + 1);
    });
  }

  return (
    <>
      <p className={styles.meta}>{drop.topic}</p>
      <p className={styles.question}>{drop.question}</p>
      <ul className={styles.options}>
        {drop.options.map((o, i) => (
          <li key={i}>
            <button
              type="button"
              className={styles.option}
              disabled={done || pending}
              data-state={done ? (i === answer ? "right" : i === choice ? "wrong" : undefined) : undefined}
              onClick={() => pick(i)}
            >
              {o}
            </button>
          </li>
        ))}
      </ul>
      {done && (
        <p className={styles.explain}>
          {choice === answer ? "Right. " : "Not quite. "}
          {explanation}
        </p>
      )}
      <p className={styles.explain}>
        {days > 0 ? `${days}-day drop streak.` : "Answer today to start a streak."} A new drop lands every day.
      </p>
      {error && <p className={styles.error}>{error}</p>}
    </>
  );
}
