"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LiveKitRoom, RoomAudioRenderer } from "@livekit/components-react";
import { GraduationCap } from "lucide-react";
import type { VoiceLanguage } from "@/lib/voice/types";
import { VIVA_LENGTHS, VIVA_STYLES, type VivaStyle } from "@/lib/viva/types";
import { LANGUAGES, type VoiceCourse } from "./VoiceTutor";
import { checkMicAccess } from "@/lib/media/mic-access";
import { VoiceCall } from "./VoiceCall";
import styles from "./voice.module.css";

export interface PastViva {
  id: string;
  courseName: string;
  style: string;
  createdAt: string;
  score: number | null;
  max: number | null;
  status: string;
}

interface Live {
  serverUrl: string;
  token: string;
  maxSeconds: number;
  vivaId: string;
}

/** Viva mode: set up an oral exam, take it by voice, then go to the report card. */
export function VivaSetup({
  courses,
  initialCourseId,
  stations,
  past,
}: {
  courses: VoiceCourse[];
  initialCourseId: string | null;
  /** Line map station names per course, as focus suggestions. */
  stations: Record<string, string[]>;
  past: PastViva[];
}) {
  const router = useRouter();
  const [courseId, setCourseId] = useState(initialCourseId ?? courses[0]?.id ?? "");
  const [style, setStyle] = useState<VivaStyle>("friendly");
  const [minutes, setMinutes] = useState<number>(5);
  const [focus, setFocus] = useState("");
  const [language, setLanguage] = useState<VoiceLanguage>("auto");
  const [consent, setConsent] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const course = courses.find((c) => c.id === courseId) ?? null;
  const suggestions = stations[courseId] ?? [];

  const start = useCallback(async () => {
    setStarting(true);
    setError(null);
    const micError = await checkMicAccess();
    if (micError) {
      setError(micError);
      setStarting(false);
      return;
    }
    try {
      const res = await fetch("/api/viva/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ courseId, style, minutes, focus, language, consent }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Couldn't start the viva.");
      setLive({ serverUrl: data.serverUrl, token: data.token, maxSeconds: data.maxSeconds, vivaId: data.vivaId });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start the viva.");
    } finally {
      setStarting(false);
    }
  }, [courseId, style, minutes, focus, language, consent]);

  if (courses.length === 0) {
    return (
      <div className={styles.page}>
        <h1 className={styles.title}>Viva</h1>
        <p className={styles.muted}>
          Add a course with some notes first, then an examiner can quiz you on them.{" "}
          <Link href="/library">Go to Library</Link>
        </p>
      </div>
    );
  }

  if (live) {
    return (
      <LiveKitRoom
        serverUrl={live.serverUrl}
        token={live.token}
        connect
        audio
        video={false}
        onDisconnected={() => router.push(`/viva/${live.vivaId}`)}
        onError={(err) => setError(err.message)}
        className={styles.room}
      >
        <RoomAudioRenderer />
        <VoiceCall title={`Viva · ${course?.name ?? ""}`} maxSeconds={live.maxSeconds} variant="viva" />
      </LiveKitRoom>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>Viva</h1>
        <p className={styles.muted}>
          A spoken oral exam on your notes. The examiner asks, follows up on weak or strong answers, and
          grades each one against a rubric. You get a report card with every shaky answer linked to the page
          that has it right.
        </p>
      </header>

      <div className={styles.setup}>
        <label className={styles.field}>
          <span>Course</span>
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.field}>
          <span>Focus (optional)</span>
          <input
            className={styles.textInput}
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            placeholder="Whole course, or a unit or topic"
            list="viva-focus"
            maxLength={120}
          />
          <datalist id="viva-focus">
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>

        <fieldset>
          <legend className={styles.legend}>Examiner</legend>
          <div className={styles.choices}>
            {VIVA_STYLES.map((s) => (
              <button
                key={s.value}
                type="button"
                className={styles.choice}
                data-on={style === s.value}
                aria-pressed={style === s.value}
                onClick={() => setStyle(s.value)}
              >
                {s.label}
                <span>{s.blurb}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className={styles.legend}>Length</legend>
          <div className={styles.choices}>
            {VIVA_LENGTHS.map((m) => (
              <button
                key={m}
                type="button"
                className={styles.choice}
                data-on={minutes === m}
                aria-pressed={minutes === m}
                onClick={() => setMinutes(m)}
              >
                {m} min
              </button>
            ))}
          </div>
        </fieldset>

        <label className={styles.field}>
          <span>Language</span>
          <select value={language} onChange={(e) => setLanguage(e.target.value as VoiceLanguage)}>
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.consent}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>
            Help improve LoreBook&apos;s examiner: let us use this viva&apos;s questions, my answers and the
            grades to train a better examiner. Optional; you can change it later on the report.
          </span>
        </label>

        <button type="button" className={styles.startBtn} onClick={start} disabled={starting || !courseId}>
          <GraduationCap size={18} aria-hidden />
          {starting ? "Preparing questions…" : "Start the viva"}
        </button>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <p className={styles.fine}>
          Uses your microphone and your daily voice minutes (15 a day in beta). Audio isn&apos;t recorded; the
          transcript and grades are saved to your report.
        </p>
      </div>

      {past.length > 0 && (
        <section className={styles.past} aria-label="Past vivas">
          <h2 className={styles.legend}>Past vivas</h2>
          <ul>
            {past.map((v) => (
              <li key={v.id}>
                <Link href={`/viva/${v.id}`}>
                  <span>{v.courseName}</span>
                  <span className={styles.muted}>
                    {new Date(v.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ·{" "}
                    {VIVA_STYLES.find((s) => s.value === v.style)?.label ?? v.style}
                  </span>
                  <strong>
                    {v.status === "done" && v.max ? `${Math.round(((v.score ?? 0) / v.max) * 100)}%` : "…"}
                  </strong>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
