"use client";

import { useState } from "react";
import { Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineMath } from "@/components/study/SimpleMarkdown";
import styles from "./live.module.css";

export interface ResultRow {
  name: string;
  marks: number;
  score: number;
  rank: number;
  perQuestion: ("correct" | "incorrect" | "no answer")[];
}

function csvCell(v: string | number) {
  const s = String(v);
  // Quote anything with separators, and defuse spreadsheet formulas.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function fileName(title: string) {
  const day = new Date().toISOString().slice(0, 10);
  return `${title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "live-quiz"}-marks-${day}.csv`;
}

export function LiveResults({
  title,
  total,
  rows,
  perQuestion,
}: {
  title: string;
  total: number;
  rows: ResultRow[];
  perQuestion: { idx: number; prompt: string; pct: number }[];
}) {
  const [copied, setCopied] = useState(false);
  const pct = (m: number) => (total ? Math.round((m / total) * 100) : 0);

  function download() {
    const header = ["Name", "Marks", "Total", "Percent", "Score", "Rank", ...perQuestion.map((q) => `Q${q.idx + 1}`)];
    const lines = [header, ...rows.map((r) => [r.name, r.marks, total, pct(r.marks), r.score, r.rank, ...r.perQuestion])];
    const csv = "﻿" + lines.map((l) => l.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName(title);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function copy() {
    const text = ["Name\tMarks\tTotal\tPercent", ...rows.map((r) => `${r.name}\t${r.marks}\t${total}\t${pct(r.marks)}`)].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked; the table is still there to select */
    }
  }

  if (rows.length === 0) {
    return (
      <div className={styles.empty}>
        <p>Nobody has played yet.</p>
      </div>
    );
  }

  return (
    <>
      <div className={styles.actions}>
        <Button size="lg" onClick={download}>
          <Download /> Download marks (CSV)
        </Button>
        <Button variant="outline" size="lg" onClick={copy}>
          <Copy /> {copied ? "Copied" : "Copy marks"}
        </Button>
        <span className={styles.hint}>Opens in Excel or Google Sheets. Copy pastes straight into a sheet.</span>
      </div>

      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className="sr-only">Marks for {title}</caption>
          <thead>
            <tr>
              <th scope="col">Rank</th>
              <th scope="col">Name</th>
              <th scope="col">Marks</th>
              <th scope="col">%</th>
              <th scope="col">Score</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.name}-${i}`}>
                <td>{r.rank}</td>
                <td>{r.name}</td>
                <td>
                  {r.marks}/{total}
                </td>
                <td>{pct(r.marks)}%</td>
                <td>{r.score.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className={styles.section} aria-labelledby="per-q">
        <h2 id="per-q" className={styles.h2}>
          Each question
        </h2>
        <p className={styles.hint}>Low scores point at topics to go over again.</p>
        <ol className={styles.qStats}>
          {perQuestion.map((q) => (
            <li key={q.idx} className={styles.qStat} data-weak={q.pct < 50}>
              <span className={styles.qStatNum}>Q{q.idx + 1}</span>
              <span className={styles.qStatText}>
                <InlineMath text={q.prompt} />
              </span>
              <span className={styles.qStatBar} aria-hidden>
                <span style={{ width: `${q.pct}%` }} />
              </span>
              <span className={styles.qStatPct}>{q.pct}% correct</span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
