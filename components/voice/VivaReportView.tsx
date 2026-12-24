"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { VoiceSource } from "@/lib/voice/types";
import { VIVA_STYLES, type TurnEvaluation, type VivaReport, type VivaStyle } from "@/lib/viva/types";
import styles from "./viva-report.module.css";

export interface ReportTurn {
  id: string;
  topic: string;
  kind: "main" | "probe" | "harder";
  question: string;
  answer: string;
  evaluation: TurnEvaluation | null;
  score: number;
  max: number;
  userScore: number | null;
  userFeedback: string | null;
}

const fmt = (n: number) => String(Number(n.toFixed(1)));

function sourceHref(s: VoiceSource | undefined): string | null {
  if (!s?.documentId) return null;
  return `/document/${s.documentId}${s.pageRef ? `?page=${s.pageRef}` : ""}`;
}

function sourceLabel(s: VoiceSource): string {
  return `${s.documentTitle}${s.pageRef ? `, p. ${s.pageRef}` : ""}`;
}

/** The viva report card: scores, what to fix (cited), speech habits, every answer. */
export function VivaReportView(props: {
  id: string;
  courseId: string;
  courseName: string;
  style: VivaStyle;
  minutes: number;
  focus: string | null;
  status: string;
  createdAt: string;
  report: VivaReport | null;
  sources: VoiceSource[];
  consent: boolean;
  turns: ReportTurn[];
  /** Signed-out demo: read-only. */
  demo?: boolean;
}) {
  const router = useRouter();
  const { report, sources } = props;
  const [waited, setWaited] = useState(0);

  // The examiner writes the report as the call closes; wait for it, then
  // ask the server to write it ourselves if the agent never reported back.
  useEffect(() => {
    if (props.status === "done") return;
    const t = setTimeout(async () => {
      if (waited === 8) {
        await fetch(`/api/viva/${props.id}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "finish" }),
        }).catch(() => undefined);
      }
      setWaited((w) => w + 1);
      router.refresh();
    }, 3000);
    return () => clearTimeout(t);
  }, [props.status, props.id, waited, router]);

  const styleLabel = VIVA_STYLES.find((s) => s.value === props.style)?.label ?? props.style;
  const pct = report && report.max > 0 ? Math.round((report.score / report.max) * 100) : null;

  return (
    <div className={styles.page}>
      {!props.demo && (
        <Link href="/viva" className={styles.back}>
          ← Viva
        </Link>
      )}
      <header className={styles.head}>
        <p className={styles.kicker}>
          {props.courseName} · {styleLabel} · {props.minutes} min
          {props.focus ? ` · ${props.focus}` : ""}
        </p>
        <h1 className={styles.title}>Viva report</h1>
      </header>

      {!report ? (
        <p className={styles.muted} aria-live="polite">
          {props.status === "done" ? "No report for this viva." : "Writing your report card…"}
        </p>
      ) : (
        <>
          <section className={styles.score}>
            <div className={styles.big}>
              {pct !== null ? `${pct}%` : "–"}
              <span>
                {fmt(report.score)} / {fmt(report.max)} marks
              </span>
            </div>
            {report.summary && <p>{report.summary}</p>}
          </section>

          {report.topics.length > 0 && (
            <section className={styles.block}>
              <h2>By topic</h2>
              <ul className={styles.bars}>
                {report.topics.map((t) => {
                  const p = t.max > 0 ? Math.round((t.score / t.max) * 100) : 0;
                  return (
                    <li key={t.topic}>
                      <span>{t.topic}</span>
                      <span className={styles.bar} aria-hidden>
                        <span style={{ width: `${p}%` }} />
                      </span>
                      <span className={styles.num}>{p}%</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <div className={styles.twoCol}>
            {report.strongest.length > 0 && (
              <section className={styles.block}>
                <h2>Strongest</h2>
                <ul className={styles.list}>
                  {report.strongest.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </section>
            )}
            {report.weakest.length > 0 && (
              <section className={styles.block}>
                <h2>Needs work</h2>
                <ul className={styles.list}>
                  {report.weakest.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          {report.claims.length > 0 && (
            <section className={styles.block}>
              <h2>What you said vs your notes</h2>
              <ul className={styles.claims}>
                {report.claims.map((c, i) => {
                  const src = c.source !== null ? sources[c.source] : undefined;
                  const href = sourceHref(src);
                  return (
                    <li key={i}>
                      <q>{c.quote}</q>
                      <p>{c.correction}</p>
                      {href && src && (
                        <Link href={href} className={styles.cite}>
                          {sourceLabel(src)}
                        </Link>
                      )}
                      {!href && src && <span className={styles.cite}>{sourceLabel(src)}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {report.practise.length > 0 && (
            <section className={styles.block}>
              <h2>Practise these next</h2>
              <ol className={styles.list}>
                {report.practise.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              {!props.demo && (
                <p className={styles.actions}>
                  <Link href={`/chat/${props.courseId}?tutor=1`}>Practise with the tutor</Link>
                  <Link href={`/viva?course=${props.courseId}`}>Take another viva</Link>
                </p>
              )}
            </section>
          )}

          <section className={styles.block}>
            <h2>How you spoke</h2>
            <p className={styles.muted}>
              {report.speech.answers} answers, {report.speech.words} words, {report.speech.fillers} filler word
              {report.speech.fillers === 1 ? "" : "s"}
              {report.speech.fillers > 0
                ? ` (${Object.entries(report.speech.fillerWords)
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 4)
                    .map(([w, n]) => `“${w}” ×${n}`)
                    .join(", ")})`
                : ""}
              .
            </p>
          </section>
        </>
      )}

      {props.turns.length > 0 && (
        <section className={styles.block}>
          <h2>Every answer</h2>
          <ol className={styles.turns}>
            {props.turns.map((t) => (
              <TurnItem key={t.id} vivaId={props.id} turn={t} sources={sources} demo={props.demo} />
            ))}
          </ol>
        </section>
      )}

      {!props.demo && <ConsentToggle vivaId={props.id} initial={props.consent} />}
    </div>
  );
}

function TurnItem({
  vivaId,
  turn,
  sources,
  demo = false,
}: {
  vivaId: string;
  turn: ReportTurn;
  sources: VoiceSource[];
  demo?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [score, setScore] = useState<string>(turn.userScore !== null ? String(turn.userScore) : "");
  const [reason, setReason] = useState(turn.userFeedback ?? "");
  const [saved, setSaved] = useState(turn.userScore !== null);
  const [error, setError] = useState<string | null>(null);
  const ev = turn.evaluation;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch(`/api/viva/${vivaId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "feedback", turnId: turn.id, userScore: Number(score), feedback: reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.error ?? "Couldn't save.");
    setSaved(true);
    setOpen(false);
  }

  return (
    <li className={styles.turn}>
      <div className={styles.turnHead}>
        <span className={styles.kind}>
          {turn.topic}
          {turn.kind !== "main" ? ` · ${turn.kind === "probe" ? "probe" : "harder follow-up"}` : ""}
        </span>
        <span className={styles.num} data-verdict={ev?.verdict}>
          {fmt(turn.score)}/{fmt(turn.max)}
        </span>
      </div>
      <p className={styles.q}>{turn.question}</p>
      <p className={styles.a}>{turn.answer || <em>No answer</em>}</p>
      {ev && ev.missed.length > 0 && (
        <div className={styles.missed}>
          <strong>Missed</strong>
          <ul>
            {ev.missed.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}
      {ev?.claims.map((c, i) => {
        const src = c.source !== null ? sources[c.source] : undefined;
        const href = sourceHref(src);
        return href && src ? (
          <Link key={i} href={href} className={styles.cite}>
            {sourceLabel(src)}
          </Link>
        ) : null;
      })}
      {!demo && (
        <div className={styles.feedback}>
          {saved && !open ? (
            <p className={styles.muted}>
              You marked this {score}/{fmt(turn.max)}. Thanks, that helps the examiner get fairer.{" "}
              <button type="button" className={styles.link} onClick={() => setOpen(true)}>
                Change
              </button>
            </p>
          ) : !open ? (
            <button type="button" className={styles.link} onClick={() => setOpen(true)}>
              This grade was unfair
            </button>
          ) : (
            <form onSubmit={save} className={styles.fbForm}>
              <label>
                <span>Fair score (out of {fmt(turn.max)})</span>
                <input
                  type="number"
                  min={0}
                  max={turn.max}
                  step={0.5}
                  value={score}
                  onChange={(e) => setScore(e.target.value)}
                  required
                />
              </label>
              <label>
                <span>Why (optional)</span>
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
              </label>
              <button type="submit">Save</button>
              <button type="button" className={styles.link} onClick={() => setOpen(false)}>
                Cancel
              </button>
              {error && <p role="alert">{error}</p>}
            </form>
          )}
        </div>
      )}
    </li>
  );
}

function ConsentToggle({ vivaId, initial }: { vivaId: string; initial: boolean }) {
  const [on, setOn] = useState(initial);
  return (
    <label className={styles.consent}>
      <input
        type="checkbox"
        checked={on}
        onChange={async (e) => {
          const next = e.target.checked;
          setOn(next);
          await fetch(`/api/viva/${vivaId}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "consent", consent: next }),
          }).catch(() => setOn(!next));
        }}
      />
      <span>Let LoreBook use this viva (questions, my answers, grades and my corrections) to train a better examiner.</span>
    </label>
  );
}
