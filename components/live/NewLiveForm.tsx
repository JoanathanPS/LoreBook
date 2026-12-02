"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, FileUp, Lightbulb, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DRAFT_SIZES, draftLimit, draftSeconds } from "@/lib/live/plans";
import { DEFAULT_TIME_LIMIT, TIME_LIMITS } from "@/lib/live/types";
import styles from "./live.module.css";

export interface CourseOption {
  id: string;
  name: string;
  documents: number;
  stations: string[];
}

type Source = "course" | "topic" | "import";
type Difficulty = "easy" | "medium" | "hard" | "mixed";

const LANGUAGES = ["English", "Hindi", "Tamil", "Telugu", "Kannada", "Malayalam", "Marathi", "Bengali", "French", "Spanish"];
const MAX_FILE_BYTES = 1_000_000;

export function NewLiveForm({ courses, initialCourseId }: { courses: CourseOption[]; initialCourseId?: string }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<Source>(courses.some((c) => c.documents > 0) ? "course" : "topic");
  const [courseId, setCourseId] = useState(
    courses.find((c) => c.id === initialCourseId)?.id ?? courses.find((c) => c.documents > 0)?.id ?? courses[0]?.id ?? "",
  );
  const [topics, setTopics] = useState<string[]>([]);
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState("");
  const [importText, setImportText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [count, setCount] = useState(10);
  const [timeLimit, setTimeLimit] = useState(DEFAULT_TIME_LIMIT);
  const [difficulty, setDifficulty] = useState<Difficulty>("mixed");
  const [language, setLanguage] = useState("English");
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const course = courses.find((c) => c.id === courseId);
  const sizes = DRAFT_SIZES.filter((n) => n <= draftLimit());

  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const t = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [busy]);

  function toggle(t: string) {
    setTopics((list) => (list.includes(t) ? list.filter((x) => x !== t) : list.length >= 6 ? list : [...list, t]));
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (file.size > MAX_FILE_BYTES) {
      setError("That file is over 1 MB. Paste just the questions instead.");
      return;
    }
    setFileName(file.name);
    setImportText(await file.text());
  }

  const canSubmit =
    !busy &&
    (source === "course" ? !!course && course.documents > 0 : source === "topic" ? topic.trim().length >= 3 : importText.trim().length >= 10);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source,
          courseId: source === "course" ? courseId : undefined,
          topics: source === "course" ? topics : undefined,
          topic: source === "topic" ? topic : source === "import" ? fileName?.replace(/\.[^.]+$/, "") : undefined,
          text: source === "import" ? importText : undefined,
          level: source === "topic" ? level : undefined,
          count,
          timeLimit,
          difficulty,
          language,
        }),
      });
      const json = (await res.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (!res.ok || !json?.id) throw new Error(json?.error ?? `Couldn't make the quiz (HTTP ${res.status}).`);
      router.push(`/live/${json.id}/edit`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make the quiz.");
      setBusy(false);
    }
  }

  const label =
    source === "import"
      ? busy
        ? `Reading your questions… ${elapsed}s`
        : "Read my questions"
      : busy
        ? `Drafting ${count} questions… ${elapsed}s`
        : `Draft ${count} questions`;

  return (
    <div className={styles.card}>
      <div className={styles.sourceTabs} role="tablist" aria-label="Where the questions come from">
        {(
          [
            ["course", <BookOpen key="i" size={16} />, "From a course", "Your uploaded sources, with page citations"],
            ["topic", <Lightbulb key="i" size={16} />, "From a topic", "Type any topic; no files needed"],
            ["import", <FileUp key="i" size={16} />, "Import questions", "A CSV, worksheet or list you already have"],
          ] as const
        ).map(([id, icon, name, hint]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={source === id}
            className={styles.sourceTab}
            onClick={() => setSource(id)}
            disabled={busy}
          >
            <strong>
              {icon} {name}
            </strong>
            <span>{hint}</span>
          </button>
        ))}
      </div>

      {source === "course" &&
        (courses.length === 0 ? (
          <p className={styles.hint}>You have no courses yet. Use “From a topic”, or add sources in the Depot first.</p>
        ) : (
          <>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Course</span>
              <select
                className={styles.select}
                value={courseId}
                onChange={(e) => {
                  setCourseId(e.target.value);
                  setTopics([]);
                }}
                disabled={busy}
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.documents === 0 ? "(no sources yet)" : ""}
                  </option>
                ))}
              </select>
            </label>
            {course && course.stations.length > 0 && (
              <fieldset className={styles.field}>
                <legend className={styles.fieldLabel}>Topics (optional, from the Line map)</legend>
                <div className={styles.chips}>
                  {course.stations.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={styles.chip}
                      aria-pressed={topics.includes(s)}
                      onClick={() => toggle(s)}
                      disabled={busy}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <p className={styles.hint}>Leave all off for questions across the whole course.</p>
              </fieldset>
            )}
          </>
        ))}

      {source === "topic" && (
        <>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>What is the quiz about?</span>
            <textarea
              className={styles.textarea}
              rows={3}
              maxLength={1500}
              placeholder="e.g. Photosynthesis: light and dark reactions, chlorophyll, factors affecting the rate"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              disabled={busy}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Who is it for? (optional)</span>
            <input
              className={styles.input}
              maxLength={80}
              placeholder="e.g. Class 9 CBSE, first-year engineering"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              disabled={busy}
            />
          </label>
          <p className={styles.hint}>No sources means no page citations. Check facts before you play.</p>
        </>
      )}

      {source === "import" && (
        <>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Your questions</span>
            <div className={styles.actions} style={{ marginTop: 0 }}>
              <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy}>
                <FileUp /> Upload a file
              </Button>
              <span className={styles.hint}>{fileName ?? "CSV, TXT or Markdown. From Excel or Sheets, save as CSV."}</span>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.tsv,.txt,.md,.json,text/plain,text/csv"
                className="sr-only"
                onChange={onFile}
                tabIndex={-1}
              />
            </div>
            <textarea
              className={styles.textarea}
              style={{ fontWeight: 400, fontSize: "0.9375rem" }}
              rows={8}
              placeholder={"…or paste them here. Any layout works, e.g.\n1. What is the SI unit of force?\na) Joule  b) Newton*  c) Watt  d) Pascal"}
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value);
                setFileName(null);
              }}
              disabled={busy}
            />
          </div>
          <p className={styles.hint}>
            AI finds the questions in any layout. Where no answer is marked it works one out and flags it for you to
            check. Up to 50 questions.
          </p>
        </>
      )}

      <div className={styles.settingsGrid}>
        {source !== "import" && (
          <fieldset className={styles.field}>
            <legend className={styles.fieldLabel}>How many questions?</legend>
            <div className={styles.chips}>
              {sizes.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={styles.chip}
                  aria-pressed={count === n}
                  onClick={() => setCount(n)}
                  disabled={busy}
                >
                  {n}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Seconds per question</span>
          <select className={styles.select} value={timeLimit} onChange={(e) => setTimeLimit(Number(e.target.value))} disabled={busy}>
            {TIME_LIMITS.map((t) => (
              <option key={t} value={t}>
                {t} seconds
              </option>
            ))}
          </select>
        </label>
        {source !== "import" && (
          <>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Difficulty</span>
              <select
                className={styles.select}
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as Difficulty)}
                disabled={busy}
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
                <option value="mixed">Mixed</option>
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Language</span>
              <select className={styles.select} value={language} onChange={(e) => setLanguage(e.target.value)} disabled={busy}>
                {LANGUAGES.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <div className={styles.actions}>
        <Button size="lg" onClick={create} disabled={!canSubmit}>
          <Sparkles />
          {label}
        </Button>
        {source !== "import" && !busy && <span className={styles.hint}>About {draftSeconds(count)} seconds. You can edit everything after.</span>}
      </div>
    </div>
  );
}
