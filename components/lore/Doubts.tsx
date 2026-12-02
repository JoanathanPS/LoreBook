"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { postDoubt, replyToDoubt } from "@/lib/actions/lore";
import type { LoreDoubt } from "@/lib/lore/data";
import { GENERAL_KNOWLEDGE_LABEL } from "@/lib/chat/general";
import styles from "./lore.module.css";

const STATUS: Record<LoreDoubt["status"], string> = {
  open: "Waiting for a senior",
  verified: "Verified",
  corrected: "Corrected",
};

function DoubtItem({ doubt }: { doubt: LoreDoubt }) {
  const router = useRouter();
  const [mode, setMode] = useState<null | "correct" | "answer">(null);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const verifiedByMe = doubt.replies.some((r) => r.mine && r.kind === "verify");

  const send = (kind: "verify" | "correct" | "answer") =>
    start(async () => {
      const res = await replyToDoubt(doubt.id, kind, body);
      if (res.error) {
        setError(res.error);
        return;
      }
      setBody("");
      setMode(null);
      setError(null);
      router.refresh();
    });

  return (
    <li className={styles.doubt}>
      <div className={styles.actions} style={{ marginBottom: "0.375rem" }}>
        <span className={styles.status} data-status={doubt.status}>
          {STATUS[doubt.status]}
        </span>
        <span className={styles.meta}>{doubt.mine ? "Your doubt" : "A classmate asked"}</span>
      </div>
      <p className={styles.doubtQ}>{doubt.question}</p>
      {doubt.aiAnswer ? (
        <p className={styles.answer}>
          <strong>AI answer. </strong>
          {doubt.aiAnswer.replace(GENERAL_KNOWLEDGE_LABEL, "(From general knowledge, not notes)")}
        </p>
      ) : (
        <p className={styles.note}>The AI couldn&rsquo;t answer this one. A classmate can.</p>
      )}
      {doubt.replies.length > 0 && (
        <ul className={styles.replies}>
          {doubt.replies.map((r) => (
            <li key={r.id}>
              <strong>{r.mine ? "You" : (r.by ?? "A classmate")}</strong>{" "}
              {r.kind === "verify" ? "checked it: looks right." : r.kind === "correct" ? "corrected it: " : "answered: "}
              {r.kind !== "verify" && r.body}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.actions} style={{ marginTop: "0.625rem" }}>
        {!doubt.mine && doubt.aiAnswer && !verifiedByMe && (
          <button type="button" className={styles.btn} disabled={pending} onClick={() => send("verify")}>
            Looks right
          </button>
        )}
        {!doubt.mine && doubt.aiAnswer && (
          <button type="button" className={styles.btn} onClick={() => setMode(mode === "correct" ? null : "correct")}>
            Correct it
          </button>
        )}
        <button type="button" className={styles.btn} onClick={() => setMode(mode === "answer" ? null : "answer")}>
          Add an answer
        </button>
      </div>
      {mode && (
        <div className={styles.ask} style={{ marginTop: "0.625rem" }}>
          <textarea
            className={styles.field}
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={mode === "correct" ? "What's wrong, and what's right?" : "Your answer"}
            aria-label={mode === "correct" ? "Your correction" : "Your answer"}
          />
          <div className={styles.actions}>
            <button
              type="button"
              className={`${styles.btn} ${styles.primary}`}
              disabled={pending}
              onClick={() => send(mode)}
            >
              Post
            </button>
          </div>
        </div>
      )}
      {error && <p className={styles.error}>{error}</p>}
    </li>
  );
}

export function Doubts({ code, doubts }: { code: string; doubts: LoreDoubt[] }) {
  const router = useRouter();
  const [question, setQuestion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <>
      <form
        className={styles.ask}
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const res = await postDoubt(code, question);
            if (res.error) {
              setError(res.error);
              return;
            }
            setQuestion("");
            setError(null);
            router.refresh();
          });
        }}
      >
        <textarea
          className={styles.field}
          rows={2}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Stuck on something? Ask your batch. The AI answers first and seniors check it. Your name isn't shown."
          aria-label="Your doubt"
          required
        />
        <div className={styles.actions}>
          <button type="submit" className={`${styles.btn} ${styles.primary}`} disabled={pending}>
            {pending ? "Answering…" : "Post doubt"}
          </button>
        </div>
        {error && <p className={styles.error}>{error}</p>}
      </form>
      {doubts.length ? (
        <ul className={styles.list}>
          {doubts.map((d) => (
            <DoubtItem key={d.id} doubt={d} />
          ))}
        </ul>
      ) : (
        <p className={styles.note}>No doubts yet. Ask the first one.</p>
      )}
    </>
  );
}
