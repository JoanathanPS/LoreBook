"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, FileText, GraduationCap, MessageSquare, RefreshCw, X } from "lucide-react";
import type { Station } from "@/lib/study/line-map";
import { courseLineVar } from "@/lib/course-color";
import { loadingLines } from "@/components/chat/loading-lines";
import styles from "./LineMap.module.css";

const WEIGHT_LABEL = ["", "Rarely examined", "Sometimes examined", "Often examined", "Very likely examined", "Almost certainly examined"];

/** 0 = hollow, 1 = solid. Null mastery = not started (hollow). */
function fillOf(m: number | null): number {
  return m == null ? 0 : Math.max(0, Math.min(1, (m - 0.3) / 0.6));
}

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
  demo = false,
}: {
  courseId: string;
  courseName: string;
  stations: Station[];
  readyDocs: number;
  /** Signed-out demo: read-only, actions point to sign-up. */
  demo?: boolean;
}) {
  const router = useRouter();
  const [stations, setStations] = useState(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setStations(initial), [initial]);

  const active = stations.find((s) => s.id === selected) ?? null;
  const mastered = stations.filter((s) => (s.mastery ?? 0) >= 0.8).length;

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

  return (
    <div className={styles.page} style={{ "--line": courseLineVar(courseId) } as React.CSSProperties}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>Line map</h1>
          <p className={styles.sub}>
            {stations.length
              ? `${courseName}, station by station. ${mastered} of ${stations.length} mastered.`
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
          {readyDocs === 0 ? (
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
              <p>
                LoreBook reads your {readyDocs} {readyDocs === 1 ? "source" : "sources"}, picks out the main topics in the order
                to learn them, and links each one to the pages that teach it. Takes about 20 seconds.
              </p>
              <button type="button" className={styles.primary} onClick={build}>
                Draw the line map
              </button>
            </>
          )}
        </section>
      ) : (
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
                          style={{ width: size, height: size, "--fill": `${Math.round(fill * 100)}%` } as React.CSSProperties}
                        />
                      </span>
                      <span className={styles.stationName}>{s.name}</span>
                      <span className={styles.stationMeta}>
                        {stateOf(s.mastery)}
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
                <div>
                  <dt>Exam</dt>
                  <dd>{WEIGHT_LABEL[active.examWeight]}</dd>
                </div>
              </dl>

              <div className={styles.actions}>
                <Link href={ask(`Explain ${active.name} using my course material.`)} className={styles.primary}>
                  <MessageSquare size={15} /> Ask about this
                </Link>
                <Link href={ask(`Quiz me on ${active.name}.`, true)} className={styles.ghost}>
                  <GraduationCap size={15} /> Quiz me
                </Link>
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
                        <Link href={ask(q, true)}>{q}</Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </aside>
          )}
        </div>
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
