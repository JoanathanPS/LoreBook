"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PenLine, ScrollText } from "lucide-react";
import type { MockQuestion } from "@/lib/study/mock-paper";
import { loadingLines } from "@/components/chat/loading-lines";
import { InlineMath, SimpleMarkdown } from "@/components/study/SimpleMarkdown";
import { DEMO_MOCK } from "@/lib/demo/content";
import styles from "./MockPaper.module.css";

interface Marked {
  awarded: number;
  feedback: string;
  hit: boolean[];
}

/** Five exam-style questions on the most likely stations, marked against a scheme. */
export function MockPaper({ courseId, courseName, demo = false }: { courseId: string; courseName: string; demo?: boolean }) {
  const [paper, setPaper] = useState<MockQuestion[] | null>(null);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [marked, setMarked] = useState<Record<string, Marked>>({});
  const [marking, setMarking] = useState<string | null>(null);

  if (demo) return <DemoPaper />;

  async function writePaper() {
    setWriting(true);
    setError(null);
    setMarked({});
    setAnswers({});
    try {
      const res = await fetch(`/api/courses/${courseId}/mock-paper`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { questions?: MockQuestion[]; error?: string };
      if (!res.ok || !body.questions) throw new Error(body.error ?? "Couldn't write the mock paper.");
      setPaper(body.questions);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't write the mock paper.");
    } finally {
      setWriting(false);
    }
  }

  async function mark(q: MockQuestion) {
    const answer = answers[q.id]?.trim();
    if (!answer) return;
    setMarking(q.id);
    setError(null);
    try {
      const res = await fetch(`/api/courses/${courseId}/mock-paper/mark`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stationId: q.stationId, question: q.question, marks: q.marks, markScheme: q.markScheme, answer }),
      });
      const body = (await res.json().catch(() => ({}))) as Marked & { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't mark that.");
      setMarked((m) => ({ ...m, [q.id]: body }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't mark that.");
    } finally {
      setMarking(null);
    }
  }

  const total = paper?.reduce((s, q) => s + q.marks, 0) ?? 0;
  const done = paper?.filter((q) => marked[q.id]) ?? [];
  const scored = done.reduce((s, q) => s + (marked[q.id]?.awarded ?? 0), 0);
  const possible = done.reduce((s, q) => s + q.marks, 0);

  return (
    <section className={styles.mock} aria-labelledby="mock">
      <div className={styles.mockHead}>
        <div>
          <h2 id="mock">Mock paper</h2>
          <p className={styles.sub}>
            {paper
              ? `${paper.length} questions, ${total} marks. ${
                  done.length ? `Marked ${done.length} of ${paper.length}: ${scored}/${possible} so far.` : "Answer in your own words, then mark each one."
                }`
              : "Five exam-style questions on the most likely stations, written from your own sources and marked against a mark scheme."}
          </p>
        </div>
        <button type="button" className={styles.primary} onClick={writePaper} disabled={writing}>
          <ScrollText size={16} />
          {writing ? "Writing" : paper ? "New paper" : "Write a mock paper"}
        </button>
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {writing && <Setting courseName={courseName} />}

      {paper && !writing && (
        <ol className={styles.questions}>
          {paper.map((q, i) => {
            const m = marked[q.id];
            return (
              <li key={q.id} className={styles.question}>
                <div className={styles.qHead}>
                  <span className={styles.qNum}>Q{i + 1}</span>
                  <span className={styles.qTopic}>{q.topic}</span>
                  <span className={styles.qMarks}>{m ? `${m.awarded}/${q.marks}` : `${q.marks} marks`}</span>
                </div>
                <div className={styles.qText}>
                  <SimpleMarkdown text={q.question} />
                </div>
                {q.sources.length > 0 && (
                  <p className={styles.qSources}>
                    From{" "}
                    {q.sources.map((s, k) => (
                      <span key={k}>
                        {k > 0 && ", "}
                        <Link href={`/document/${s.documentId}${s.pageRef ? `?page=${s.pageRef}` : ""}`}>
                          {s.documentTitle}
                          {s.pageRef ? ` p. ${s.pageRef}` : ""}
                        </Link>
                      </span>
                    ))}
                  </p>
                )}
                {!m ? (
                  <>
                    <label className="sr-only" htmlFor={`a-${q.id}`}>
                      Your answer to question {i + 1}
                    </label>
                    <textarea
                      id={`a-${q.id}`}
                      className={styles.answer}
                      rows={4}
                      placeholder="Your answer"
                      value={answers[q.id] ?? ""}
                      onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                    />
                    <div className={styles.qActions}>
                      <button
                        type="button"
                        className={styles.primary}
                        disabled={!answers[q.id]?.trim() || marking === q.id}
                        onClick={() => mark(q)}
                      >
                        {marking === q.id ? "Marking" : "Mark it"}
                      </button>
                      <Link href={`/grade/${courseId}`} className={styles.ghost}>
                        <PenLine size={15} /> Answered on paper?
                      </Link>
                    </div>
                  </>
                ) : (
                  <div className={styles.result}>
                    <p>{m.feedback}</p>
                    <ul className={styles.scheme}>
                      {q.markScheme.map((line, k) => (
                        <li key={k} data-hit={m.hit[k] ?? false}>
                          {line}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** Signed-out demo: a ready-made paper with its mark scheme. Nothing is sent or saved. */
function DemoPaper() {
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const total = DEMO_MOCK.reduce((s, q) => s + q.marks, 0);
  return (
    <section className={styles.mock} aria-labelledby="mock">
      <div className={styles.mockHead}>
        <div>
          <h2 id="mock">Mock paper</h2>
          <p className={styles.sub}>
            {DEMO_MOCK.length} questions, {total} marks. Try one, then check it against the mark scheme. With an account,
            LoreBook writes the paper from your own files and marks your answers.
          </p>
        </div>
      </div>
      <ol className={styles.questions}>
        {DEMO_MOCK.map((q, i) => (
          <li key={q.question} className={styles.question}>
            <div className={styles.qHead}>
              <span className={styles.qNum}>Q{i + 1}</span>
              <span className={styles.qTopic}>{q.topic}</span>
              <span className={styles.qMarks}>{q.marks} marks</span>
            </div>
            <div className={styles.qText}>
              <SimpleMarkdown text={q.question} />
            </div>
            <label className="sr-only" htmlFor={`demo-a-${i}`}>
              Your answer to question {i + 1}
            </label>
            <textarea
              id={`demo-a-${i}`}
              className={styles.answer}
              rows={3}
              placeholder="Your answer"
              value={answers[i] ?? ""}
              onChange={(e) => setAnswers((a) => ({ ...a, [i]: e.target.value }))}
            />
            <div className={styles.qActions}>
              <button
                type="button"
                className={styles.ghost}
                aria-expanded={!!open[i]}
                onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}
              >
                {open[i] ? "Hide mark scheme" : "Show mark scheme"}
              </button>
            </div>
            {open[i] && (
              <div className={styles.result}>
                <ul className={styles.scheme}>
                  {q.markScheme.map((line) => (
                    <li key={line} data-hit="true">
                      <InlineMath text={line} />
                    </li>
                  ))}
                </ul>
                <p className={styles.qSources}>From OpenStax University Physics Vol. 2, p. {q.page}</p>
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Setting({ courseName }: { courseName: string }) {
  const [i, setI] = useState(0);
  const lines = ["Setting the paper", ...loadingLines(courseName).slice(1)];
  useEffect(() => {
    const id = window.setInterval(() => setI((n) => (n + 1) % lines.length), 1800);
    return () => window.clearInterval(id);
  }, [lines.length]);
  return (
    <div className={styles.building} aria-live="polite">
      <span className={styles.track}>
        <span className={styles.train} />
      </span>
      <p key={i}>{lines[i]}…</p>
    </div>
  );
}
