"use client";

import { useState } from "react";
import Link from "next/link";
import { FileText, PenLine, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SimpleMarkdown } from "@/components/study/SimpleMarkdown";
import { sizeFor, TEMPLATES, type AnswerSize, type StructureResult } from "@/lib/grade/coach";
import styles from "./AnswerCoach.module.css";

const STATUS_LABEL = { done: "Done", weak: "Weak", missing: "Missing", "not-needed": "Not needed" } as const;

/** Layout checklist for a graded answer: what's there, what's missing, one tip. */
export function StructureCheck({ structure }: { structure: StructureResult }) {
  const t = TEMPLATES[structure.size];
  return (
    <section className={styles.box} aria-label="Answer layout">
      <h3 className={styles.h3}>
        <PenLine size={15} aria-hidden /> Layout for a {t.title}
      </h3>
      <ul className={styles.checks}>
        {structure.checks
          .filter((c) => c.status !== "not-needed")
          .map((c) => (
            <li key={c.part} data-status={c.status}>
              <span className={styles.badge} data-status={c.status}>
                {STATUS_LABEL[c.status]}
              </span>
              <strong>{c.label}</strong>
              {c.note && <span className={styles.note}>{c.note}</span>}
            </li>
          ))}
      </ul>
      {structure.tip && (
        <p className={styles.tip}>
          <strong>Biggest win:</strong> {structure.tip}
        </p>
      )}
    </section>
  );
}

interface ModelAnswerData {
  answer: string;
  sources: Array<{ label: string; documentId: string; documentTitle: string; location: string | null; pageRef: number | null }>;
}

/** On demand: a cited full-marks answer to the same question, in the right shape. */
export function ModelAnswer({
  courseId,
  question,
  marks,
  ready,
}: {
  courseId: string;
  question: string;
  marks: number | null;
  /** Already written (signed-out demo): shown on request without a server call. */
  ready?: string;
}) {
  const [data, setData] = useState<ModelAnswerData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (ready) {
      setData({ answer: ready, sources: [] });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/grade/model-answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId, question, marks }),
      });
      const body = (await res.json().catch(() => ({}))) as ModelAnswerData & { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't write the model answer.");
      setData(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't write the model answer.");
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <div className={styles.modelCta}>
        <Button type="button" variant="outline" size="sm" onClick={load} disabled={busy}>
          <Sparkles size={13} aria-hidden /> {busy ? "Writing a model answer…" : "Show a full-marks answer"}
        </Button>
        {error && (
          <span className={styles.error} role="alert">
            {error}
          </span>
        )}
      </div>
    );
  }

  return (
    <section className={styles.box} aria-label="Model answer">
      <h3 className={styles.h3}>
        <Sparkles size={15} aria-hidden /> Full-marks answer, from your material
      </h3>
      <div className={styles.answer}>
        <SimpleMarkdown text={data.answer} />
      </div>
      {data.sources.length > 0 && (
        <ul className={styles.sources}>
          {data.sources.map((s) => (
            <li key={s.label}>
              <Link href={`/document/${s.documentId}${s.pageRef ? `?page=${s.pageRef}` : ""}`} className={styles.source}>
                <span className={styles.label}>{s.label}</span>
                <FileText size={12} aria-hidden />
                {s.documentTitle}
                {s.location ? `, ${s.location}` : ""}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Before writing: the shape the examiner expects for this many marks. */
export function AnswerShape({ marks }: { marks: string }) {
  const n = Number(marks);
  const auto = Number.isFinite(n) && n > 0 ? sizeFor(n) : null;
  const [picked, setPicked] = useState<AnswerSize>("medium");
  const size = auto ?? picked;
  const t = TEMPLATES[size];

  return (
    <details className={styles.shape}>
      <summary>How to lay out a {auto ? t.title : "2, 5 or 10-mark answer"}</summary>
      {!auto && (
        <div className={styles.tabs} role="group" aria-label="Answer size">
          {(["short", "medium", "long"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={size === s} onClick={() => setPicked(s)}>
              {s === "short" ? "2 marks" : s === "medium" ? "5 marks" : "10+ marks"}
            </button>
          ))}
        </div>
      )}
      <p className={styles.note}>
        {t.length} · {t.time}
      </p>
      <ol className={styles.parts}>
        {t.parts.map((p) => (
          <li key={p.id}>
            <strong>{p.label}</strong>
            {p.optional && <span className={styles.note}> (if the topic has one)</span>}
            <span className={styles.note}>{p.hint}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
