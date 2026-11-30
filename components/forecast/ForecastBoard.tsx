"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, FileText, GraduationCap, MessageSquare, PenLine, ScrollText } from "lucide-react";
import type { Forecast } from "@/lib/study/forecast";
import type { MockQuestion } from "@/lib/study/mock-paper";
import { courseLineVar } from "@/lib/course-color";
import { loadingLines } from "@/components/chat/loading-lines";
import { SimpleMarkdown } from "@/components/study/SimpleMarkdown";
import styles from "./ForecastBoard.module.css";

const STATUS = {
  study: "Study now",
  review: "Review",
  ready: "Ready",
} as const;

const pct = (v: number) => `${Math.round(v * 100)}%`;

interface Marked {
  awarded: number;
  feedback: string;
  hit: boolean[];
}

export function ForecastBoard({
  courseId,
  courseName,
  forecast,
  hasSources,
  demo = false,
}: {
  courseId: string;
  courseName: string;
  forecast: Forecast;
  hasSources: boolean;
  /** Signed-out demo: read-only, no mock paper, actions point to sign-up. */
  demo?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paper, setPaper] = useState<MockQuestion[] | null>(null);
  const [writing, setWriting] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [marked, setMarked] = useState<Record<string, Marked>>({});
  const [marking, setMarking] = useState<string | null>(null);

  const ask = (q: string, tutor = false) =>
    demo ? "/login?mode=signup" : `/chat/${courseId}?q=${encodeURIComponent(q)}${tutor ? "&tutor=1" : ""}`;

  async function drawMap() {
    setDrawing(true);
    setError(null);
    try {
      const res = await fetch(`/api/courses/${courseId}/line-map`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't read the course.");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read the course.");
    } finally {
      setDrawing(false);
    }
  }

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
  const scored = paper?.reduce((s, q) => s + (marked[q.id]?.awarded ?? 0), 0) ?? 0;
  const doneCount = paper?.filter((q) => marked[q.id]).length ?? 0;

  return (
    <div className={styles.page} style={{ "--line": courseLineVar(courseId) } as React.CSSProperties}>
      <header className={styles.head}>
        <h1 className={styles.title}>Departures</h1>
        <p className={styles.sub}>What&rsquo;s likely on your {courseName} exam, and what to study first.</p>
      </header>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {forecast.rows.length === 0 ? (
        <section className={styles.empty}>
          {!hasSources ? (
            <>
              <h2>No sources yet</h2>
              <p>The board is built from your course material. Add slides, notes or a past paper first.</p>
              <Link href={`/course/${courseId}`} className={styles.primary}>
                Add sources
              </Link>
            </>
          ) : drawing ? (
            <Building courseName={courseName} />
          ) : (
            <>
              <h2>Build the board</h2>
              <p>LoreBook maps the course&rsquo;s topics from your sources, then ranks them by how likely they are to come up.</p>
              <button type="button" className={styles.primary} onClick={drawMap}>
                Build the forecast
              </button>
            </>
          )}
        </section>
      ) : (
        <>
          <p className={styles.confidence} data-level={forecast.confidence}>
            {forecast.confidence === "low"
              ? "Based on your material and the course outline. Add a past exam paper in the course hub to sharpen this."
              : `Sharpened by ${forecast.examPapers} past ${forecast.examPapers === 1 ? "paper" : "papers"}.`}
          </p>

          <div className={styles.board} role="table" aria-label="Exam forecast">
            <div className={styles.boardHead} role="row">
              <span role="columnheader">#</span>
              <span role="columnheader">Topic</span>
              <span role="columnheader">Likely</span>
              <span role="columnheader">You</span>
              <span role="columnheader">Status</span>
            </div>
            {forecast.rows.map((r, i) => {
              const isOpen = open === r.station.id;
              return (
                <div key={r.station.id} className={styles.rowWrap} data-open={isOpen} role="rowgroup">
                  <button
                    type="button"
                    className={styles.row}
                    role="row"
                    aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : r.station.id)}
                    style={{ animationDelay: `${i * 40}ms` }}
                  >
                    <span className={styles.gate} role="cell">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span className={styles.topic} role="cell">
                      {r.station.name}
                      <ChevronDown size={15} className={styles.chev} aria-hidden />
                    </span>
                    <span className={styles.likely} role="cell">
                      <span className={styles.meter}>
                        <span style={{ width: pct(r.likelihood) }} />
                      </span>
                      {pct(r.likelihood)}
                    </span>
                    <span className={styles.you} role="cell">
                      {r.readiness == null ? "Not checked" : pct(r.readiness)}
                    </span>
                    <span className={styles.status} data-status={r.status} role="cell">
                      {STATUS[r.status]}
                    </span>
                  </button>
                  {isOpen && (
                    <div className={styles.detail}>
                      <p className={styles.desc}>{r.station.description}</p>
                      {r.reasons.length > 0 && (
                        <ul className={styles.reasons}>
                          {r.reasons.map((why) => (
                            <li key={why}>{why}</li>
                          ))}
                        </ul>
                      )}
                      {r.station.evidence.length > 0 && (
                        <ul className={styles.chips}>
                          {r.station.evidence.slice(0, 5).map((e, k) => (
                            <li key={k}>
                              <Link
                                href={demo ? "/login?mode=signup" : `/document/${e.documentId}${e.pageRef ? `?page=${e.pageRef}` : ""}`}
                                className={styles.chip}
                              >
                                <FileText size={13} />
                                <span className={styles.truncate}>{e.documentTitle}</span>
                                {e.pageRef && <span className={styles.muted}>p. {e.pageRef}</span>}
                                {e.isExamPaper && <span className={styles.paperTag}>past paper</span>}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className={styles.actions}>
                        <Link href={ask(`Explain ${r.station.name} using my course material.`)} className={styles.ghost}>
                          <MessageSquare size={15} /> Ask about this
                        </Link>
                        <Link href={ask(`Quiz me on ${r.station.name}.`, true)} className={styles.ghost}>
                          <GraduationCap size={15} /> Quiz me
                        </Link>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {demo ? (
            <section className={styles.mock}>
              <div className={styles.mockHead}>
                <div>
                  <h2>Mock paper</h2>
                  <p className={styles.sub}>
                    Signed-in students get a 5-question mock exam on these topics, written from their own sources and marked
                    against a mark scheme.
                  </p>
                </div>
                <Link href="/login?mode=signup" className={styles.primary}>
                  <ScrollText size={16} /> Sign up free
                </Link>
              </div>
            </section>
          ) : (
          <section className={styles.mock} aria-labelledby="mock">
            <div className={styles.mockHead}>
              <div>
                <h2 id="mock">Mock paper</h2>
                <p className={styles.sub}>
                  {paper
                    ? `${paper.length} questions, ${total} marks. ${doneCount ? `Marked ${doneCount} of ${paper.length}: ${scored}/${paper
                        .filter((q) => marked[q.id])
                        .reduce((s, q) => s + q.marks, 0)} so far.` : "Answer in your own words, then mark each one."}`
                    : "Five exam-style questions on the most likely topics, written from your own sources and marked against a mark scheme."}
                </p>
              </div>
              <button type="button" className={styles.primary} onClick={writePaper} disabled={writing}>
                <ScrollText size={16} />
                {writing ? "Writing" : paper ? "New paper" : "Write a mock paper"}
              </button>
            </div>

            {writing && <Building courseName={courseName} lead="Setting the paper" />}

            {paper && !writing && (
              <ol className={styles.questions}>
                {paper.map((q, i) => {
                  const m = marked[q.id];
                  return (
                    <li key={q.id} className={styles.question}>
                      <div className={styles.qHead}>
                        <span className={styles.qNum}>Q{i + 1}</span>
                        <span className={styles.qTopic}>{q.topic}</span>
                        <span className={styles.qMarks}>
                          {m ? `${m.awarded}/${q.marks}` : `${q.marks} marks`}
                        </span>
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
          )}
        </>
      )}
    </div>
  );
}

function Building({ courseName, lead = "Reading the timetable" }: { courseName: string; lead?: string }) {
  const [i, setI] = useState(0);
  const lines = [lead, ...loadingLines(courseName).slice(1)];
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
