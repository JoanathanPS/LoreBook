"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Check, Plus, ThumbsUp } from "lucide-react";
import { addShareToMyCourse, toggleShareVote } from "@/lib/actions/lore";
import type { LoreShare } from "@/lib/lore/data";
import styles from "./lore.module.css";

function ShareRow({ share }: { share: LoreShare }) {
  const [voted, setVoted] = useState(share.voted);
  const [votes, setVotes] = useState(share.votes);
  const [added, setAdded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <li className={styles.row}>
      <span className={styles.rowTitle} title={share.title}>
        {share.title}
      </span>
      <span className={styles.kind}>{share.kind === "past_paper" ? "Past paper" : "Notes"}</span>
      <span className={styles.meta}>{share.mine ? "You" : (share.by ?? "A classmate")}</span>
      <button
        type="button"
        className={styles.btn}
        data-on={voted}
        aria-pressed={voted}
        aria-label={`Helpful, ${votes} ${votes === 1 ? "vote" : "votes"}`}
        disabled={pending || share.mine}
        onClick={() =>
          start(async () => {
            const res = await toggleShareVote(share.id);
            if (res.error) {
              setError(res.error);
              return;
            }
            setVoted(!!res.voted);
            setVotes((v) => v + (res.voted ? 1 : -1));
          })
        }
      >
        <ThumbsUp size={14} /> {votes}
      </button>
      {!share.mine &&
        (added ? (
          <Link href={`/course/${added}`} className={styles.btn}>
            <Check size={14} /> Added
          </Link>
        ) : (
          <button
            type="button"
            className={styles.btn}
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await addShareToMyCourse(share.id);
                if (res.error) setError(res.error);
                else setAdded(res.courseId ?? null);
              })
            }
          >
            <Plus size={14} /> Add to my course
          </button>
        ))}
      {error && <p className={styles.error}>{error}</p>}
    </li>
  );
}

export function ShareList({ shares }: { shares: LoreShare[] }) {
  return (
    <ul className={styles.list}>
      {shares.map((s) => (
        <ShareRow key={s.id} share={s} />
      ))}
    </ul>
  );
}
