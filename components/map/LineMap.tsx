"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, FileText, GraduationCap, MessageSquare, RefreshCw, X } from "lucide-react";
import type { Station } from "@/lib/study/line-map";
import type { Forecast, ForecastRow } from "@/lib/study/forecast";
import type { MemoryState } from "@/lib/srs/decay";
import { MockPaper } from "./MockPaper";
import { ExaminerCard } from "./ExaminerCard";
import type { ExaminerState } from "@/lib/study/examiner";
import { courseLineVar } from "@/lib/course-color";
import { loadingLines } from "@/components/chat/loading-lines";
import styles from "./LineMap.module.css";

const WEIGHT_LABEL = ["", "Rarely examined", "Sometimes examined", "Often examined", "Very likely examined", "Almost certainly examined"];

/** 0 = hollow, 1 = solid. Null mastery = not started (hollow). */
function fillOf(m: number | null): number {
  return m == null ? 0 : Math.max(0, Math.min(1, (m - 0.3) / 0.6));
}

const STATUS: Record<ForecastRow["status"], string> = { study: "Study now", review: "Review", ready: "Ready" };
const pct = (v: number) => `${Math.round(v * 100)}%`;

function stateOf(m: number | null): string {
  if (m == null) return "Not started";
  if (m >= 0.8) return "Mastered";
  if (m >= 0.55) return "Nearly there";
  return "Learning";
}

export function LineMap({
  courseId,
  courseName,
  stations: initial,
  readyDocs,
  syllabus = null,
  forecast,
  memory = {},
  examiner,
  demo = false,
  onDemoAsk,
}: {
  courseId: string;
  courseName: string;
  stations: Station[];
  readyDocs: number;
  /** The linked university syllabus ("CS3491"), so the map can be drawn before any source is added. */
  syllabus?: string | null;
  /** How likely each station is on the exam, and what to study first. */
  forecast?: Forecast;
  /** Memory decay per station (spaced-repetition forgetting curve). */
  memory?: Record<string, MemoryState>;
  /** Professor model: what the course's past papers say about the examiner. */
  examiner?: ExaminerState;
  /** Signed-out demo: read-only, actions point to sign-up. */
  demo?: boolean;
  /** Demo only: puts a question in the demo chat instead of opening a real one. */
  onDemoAsk?: (question: string) => void;
}) {
  const router = useRouter();
  const [stations, setStations] = useState(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setStations(initial), [initial]);

  const active = stations.find((s) => s.id === selected) ?? null;
  const rowOf = new Map((forecast?.rows ?? []).map((r) => [r.station.id, r]));
  const activeRow = active ? rowOf.get(active.id) : undefined;
  // The forecast's "study now" list, most urgent first: where to start today.
  const studyFirst = (forecast?.rows ?? []).filter((r) => r.status === "study").slice(0, 3);
  const mastered = stations.filter((s) => (s.mastery ?? 0) >= 0.8).length;
  // Learned topics the student is forgetting, most faded first: one tap to refresh.
  const slipping = stations
    .filter((s) => memory[s.id]?.state === "fading" || memory[s.id]?.state === "faded")
    .sort((a, b) => (memory[a.id]?.recall ?? 1) - (memory[b.id]?.recall ?? 1));

  async function build() {
    setBuilding(true);
    setError(null);
    try {
      const res = await fetch(`/api/courses/${courseId}/line-map`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't draw the line map.");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't draw the line map.");
    } finally {
      setBuilding(false);
    }
  }

  async function markKnown(id: string) {
    setStations((prev) => prev.map((s) => (s.id === id ? { ...s, mastery: 0.9 } : s)));
    await fetch(`/api/concepts/${id}/known`, { method: "POST", body: JSON.stringify({ known: true }) });
  }

  const ask = (q: string, tutor = false) =>
    demo ? "/login?mode=signup" : `/chat/${courseId}?q=${encodeURIComponent(q)}${tutor ? "&tutor=1" : ""}`;
  const askInDemo = (q: string) =>
    onDemoAsk &&
    ((e: React.MouseEvent) => {
      e.preventDefault();
      onDemoAsk(q);
    });

  return (
    <div className={styles.page} style={{ "--line": courseLineVar(courseId) } as React.CSSProperties}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>Line map</h1>
          <p className={styles.sub}>
            {stations.length
              ? `${courseName}, station by station: how likely each topic is on the exam, and how ready you are. ${mastered} of ${stations.length} mastered.`
              : `${courseName}, drawn as a line: main topics in learning order, filled in as you master them.`}
          </p>
        </div>
        {stations.length > 0 && !demo && (
          <button type="button" className={styles.ghost} onClick={build} disabled={building}>
            <RefreshCw size={15} className={building ? styles.spin : undefined} />
            {building ? "Redrawing" : "Redraw from sources"}
          </button>
        )}
      </header>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {stations.length === 0 ? (
        <section className={styles.empty}>
          {readyDocs === 0 && !syllabus ? (
            <>
              <h2>No sources yet</h2>
              <p>Add slides, notes or a recording to this course, then draw its line.</p>
              <Link href={`/course/${courseId}`} className={styles.primary}>
                Add sources
              </Link>
            </>
          ) : building ? (
            <BuildingState courseName={courseName} />
          ) : (
            <>
              <h2>Draw the line</h2>
              {syllabus ? (
                <p>
                  Each unit of the {syllabus} syllabus becomes a station, its topics the stops
                  {readyDocs > 0
                    ? `, linked to the pages in your ${readyDocs} ${readyDocs === 1 ? "source" : "sources"} that teach them`
                    : ". Add notes later and each station links to the pages that teach it"}
                  .
                </p>
              ) : (
                <p>
                  LoreBook reads your {readyDocs} {readyDocs === 1 ? "source" : "sources"}, picks out the main topics in the
                  order to learn them, and links each one to the pages that teach it. Takes about 20 seconds.
                </p>
              )}
              <button type="button" className={styles.primary} onClick={build}>
                Draw the line map
              </button>
            </>
          )}
        </section>
      ) : (
        <>
        {slipping.length > 0 && (
          <div className={styles.slipping}>
            <span className={styles.studyLabel}>Slipping</span>
            {slipping.slice(0, 5).map((s) => (
              <Link key={s.id} className={styles.slipChip} href={ask(`Quick recall check on ${s.name}: ask me 3 short questions, one at a time.`, true)}>
                {s.name} <span>{pct(memory[s.id]!.recall ?? 0)} left</span>
              </Link>
            ))}
            <span className={styles.slipHint}>Faded stations have forgotten since you last checked. Tap for a 3-question refresh.</span>
          </div>
        )}
        {forecast && (
          <div className={styles.forecastBar}>
            {studyFirst.length > 0 && (
              <div className={styles.studyFirst}>
                <span className={styles.studyLabel}>Study first</span>
                {studyFirst.map((r) => (
                  <button
                    key={r.station.id}
                    type="button"
                    className={styles.studyChip}
                    data-selected={r.station.id === selected}
                    onClick={() => setSelected(r.station.id)}
                  >
                    {r.station.name} <span>{pct(r.likelihood)}</span>
                  </button>
                ))}
              </div>
            )}
            <p className={styles.confidence} data-level={forecast.confidence}>
              {forecast.confidence === "low"
                ? "Likelihood comes from your material and the course outline. Add a past exam paper in the course hub to sharpen it."
                : `Likelihood sharpened by ${forecast.examPapers} past ${forecast.examPapers === 1 ? "paper" : "papers"}.`}
            </p>
          </div>
        )}
        <div className={styles.layout} data-open={!!active}>
          <div className={styles.scroller}>
            <ol className={styles.line}>
              {stations.map((s, i) => {
                const fill = fillOf(s.mastery);
                const size = 18 + s.examWeight * 5;
                return (
                  <li key={s.id} className={styles.stationCol} style={{ animationDelay: `${i * 50}ms` }}>
                    <button
                      type="button"
                      className={styles.station}
                      data-selected={s.id === selected}
                      onClick={() => setSelected(s.id === selected ? null : s.id)}
                      aria-pressed={s.id === selected}
                      aria-label={`${s.name}: ${stateOf(s.mastery)}, ${WEIGHT_LABEL[s.examWeight]?.toLowerCase()}`}
                    >
                      <span className={styles.dotSlot}>
                        <span
                          className={styles.dot}
                          data-memory={memory[s.id]?.state ?? "none"}
                          style={
                            {
                              width: size,
                              height: size,
                              "--fill": `${Math.round(fill * 100)}%`,
                              "--recall": memory[s.id]?.recall ?? 1,
                            } as React.CSSProperties
                          }
                        />
                      </span>
                      <span className={styles.stationName}>{s.name}</span>
                      <span className={styles.stationMeta}>
                        {rowOf.get(s.id) ? (
                          <>
                            <span className={styles.likely}>{pct(rowOf.get(s.id)!.likelihood)} likely</span>
                            <span className={styles.status} data-status={rowOf.get(s.id)!.status}>
                              {STATUS[rowOf.get(s.id)!.status]}
                            </span>
                          </>
                        ) : (
                          stateOf(s.mastery)
                        )}
                        {(memory[s.id]?.state === "fading" || memory[s.id]?.state === "faded") && (
                          <span className={styles.fadeTag}>
                            {memory[s.id]!.state === "faded" ? "Faded" : "Fading"} · {memory[s.id]!.daysSince}d
                          </span>
                        )}
                        {s.examHits > 0 && <span className={styles.examTag}>in {s.examHits} past {s.examHits === 1 ? "paper" : "papers"}</span>}
                      </span>
                    </button>
                    {s.stops.length > 0 && (
                      <ul className={styles.stops}>
                        {s.stops.map((stop) => (
                          <li key={stop.id} className={styles.stop}>
                            <span className={styles.stopDot} data-done={(stop.mastery ?? 0) >= 0.8} aria-hidden />
                            <span>{stop.name}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          {active && (
            <aside className={styles.panel} aria-label={active.name}>
              <div className={styles.panelHead}>
                <span className={styles.panelNum}>Station {active.order + 1}</span>
                <button type="button" className={styles.iconBtn} onClick={() => setSelected(null)} aria-label="Close">
                  <X size={17} />
                </button>
              </div>
              <h2 className={styles.panelTitle}>{active.name}</h2>
              <p className={styles.panelText}>{active.description}</p>

              <dl className={styles.facts}>
                <div>
                  <dt>You</dt>
                  <dd>
                    {stateOf(active.mastery)}
                    {active.mastery != null && ` · ${Math.round(active.mastery * 100)}%`}
                  </dd>
                </div>
                {memory[active.id]?.recall != null && (
                  <div>
                    <dt>Memory</dt>
                    <dd>
                      {pct(memory[active.id]!.recall!)} recall · checked{" "}
                      {memory[active.id]!.daysSince === 0 ? "today" : `${memory[active.id]!.daysSince}d ago`}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Exam</dt>
                  <dd>
                    {activeRow ? `${pct(activeRow.likelihood)} likely · ${STATUS[activeRow.status]}` : WEIGHT_LABEL[active.examWeight]}
                  </dd>
                </div>
              </dl>
              {activeRow && activeRow.reasons.length > 0 && (
                <ul className={styles.reasons}>
                  {activeRow.reasons.map((why) => (
                    <li key={why}>{why}</li>
                  ))}
                </ul>
              )}

              <div className={styles.actions}>
                <Link
                  href={ask(`Explain ${active.name} using my course material.`)}
                  onClick={askInDemo(`Explain ${active.name}.`)}
                  className={styles.primary}
                >
                  <MessageSquare size={15} /> Ask about this
                </Link>
                {!demo && (
                  <Link href={ask(`Quiz me on ${active.name}.`, true)} className={styles.ghost}>
                    <GraduationCap size={15} /> Quiz me
                  </Link>
                )}
                {!demo && (active.mastery ?? 0) < 0.8 && (
                  <button type="button" className={styles.ghost} onClick={() => markKnown(active.id)}>
                    <Check size={15} /> I know this
                  </button>
                )}
              </div>

              {active.evidence.length > 0 && (
                <>
                  <h3 className={styles.panelLabel}>Where it&rsquo;s taught</h3>
                  <ul className={styles.evidence}>
                    {active.evidence.slice(0, 6).map((e, i) => (
                      <li key={i}>
                        <Link
                          href={
                            demo
                              ? "/login?mode=signup"
                              : `/document/${e.documentId}${e.pageRef ? `?page=${e.pageRef}` : e.timestampRef != null ? `?t=${Math.floor(e.timestampRef)}` : ""}`
                          }
                          className={styles.chip}
                        >
                          <FileText size={13} />
                          <span className={styles.truncate}>{e.documentTitle}</span>
                          {e.pageRef && <span className={styles.muted}>p. {e.pageRef}</span>}
                          {e.isExamPaper && <span className={styles.examTag}>past paper</span>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {active.stops.length > 0 && (
                <>
                  <h3 className={styles.panelLabel}>Stops on the way</h3>
                  <ul className={styles.stopList}>
                    {active.stops.map((st) => (
                      <li key={st.id}>
                        <strong>{st.name}</strong>
                        <span>{st.brief}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {active.keyQuestions.length > 0 && (
                <>
                  <h3 className={styles.panelLabel}>Could come up as</h3>
                  <ul className={styles.questions}>
                    {active.keyQuestions.map((q) => (
                      <li key={q}>
                        <Link href={ask(q, true)} onClick={askInDemo(q)}>
                          {q}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </aside>
          )}
        </div>
        {examiner && <ExaminerCard courseId={courseId} state={examiner} demo={demo} />}
        {forecast && <MockPaper courseId={courseId} courseName={courseName} demo={demo} />}
        </>
      )}
    </div>
  );
}

function BuildingState({ courseName }: { courseName: string }) {
  const [i, setI] = useState(0);
  const lines = ["Surveying the route", ...loadingLines(courseName).slice(1), "Laying track"];
  useEffect(() => {
    const id = window.setInterval(() => setI((n) => (n + 1) % lines.length), 1800);
    return () => window.clearInterval(id);
  }, [lines.length]);
  return (
    <div className={styles.building} aria-live="polite">
      <span className={styles.track}>
        <span className={styles.train} />
      </span>
      <p key={i} className={styles.buildingLine}>
        {lines[i]}…
      </p>
    </div>
  );
}
