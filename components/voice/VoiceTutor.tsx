"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { LiveKitRoom, RoomAudioRenderer } from "@livekit/components-react";
import { Mic } from "lucide-react";
import type { VoiceLanguage } from "@/lib/voice/types";
import { checkMicAccess } from "@/lib/media/mic-access";
import { VoiceCall } from "./VoiceCall";
import styles from "./voice.module.css";

export interface VoiceCourse {
  id: string;
  name: string;
}

interface Connection {
  serverUrl: string;
  token: string;
  maxSeconds: number;
}

export const LANGUAGES: { value: VoiceLanguage; label: string }[] = [
  { value: "auto", label: "Any (English, Tamil, Hindi, mixed)" },
  { value: "en", label: "English" },
  { value: "ta", label: "Tamil" },
  { value: "hi", label: "Hindi" },
];

/** Voice tutor: pick a course, talk, see formulas and sources on screen. */
export function VoiceTutor({ courses, initialCourseId }: { courses: VoiceCourse[]; initialCourseId: string | null }) {
  const [courseId, setCourseId] = useState(initialCourseId ?? courses[0]?.id ?? "");
  const [language, setLanguage] = useState<VoiceLanguage>("auto");
  const [conn, setConn] = useState<Connection | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);

  const course = courses.find((c) => c.id === courseId) ?? null;

  const start = useCallback(async () => {
    if (!courseId) return;
    setStarting(true);
    setError(null);
    setEnded(false);
    const micError = await checkMicAccess();
    if (micError) {
      setError(micError);
      setStarting(false);
      return;
    }
    try {
      const res = await fetch("/api/voice/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ courseId, language }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Couldn't start the call.");
      setConn({ serverUrl: data.serverUrl, token: data.token, maxSeconds: data.maxSeconds });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start the call.");
    } finally {
      setStarting(false);
    }
  }, [courseId, language]);

  if (courses.length === 0) {
    return (
      <div className={styles.page}>
        <h1 className={styles.title}>Voice tutor</h1>
        <p className={styles.muted}>
          Add a course with some notes first, then talk to your tutor about it.{" "}
          <Link href="/library">Go to Library</Link>
        </p>
      </div>
    );
  }

  if (conn) {
    return (
      <LiveKitRoom
        serverUrl={conn.serverUrl}
        token={conn.token}
        connect
        audio
        video={false}
        onDisconnected={() => {
          setConn(null);
          setEnded(true);
        }}
        onError={(err) => setError(err.message)}
        className={styles.room}
      >
        <RoomAudioRenderer />
        <VoiceCall title={course?.name ?? "your course"} maxSeconds={conn.maxSeconds} />
      </LiveKitRoom>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1 className={styles.title}>Voice tutor</h1>
        <p className={styles.muted}>
          Talk it through out loud. Interrupt any time. Formulas and sources show up on screen as it talks.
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
          <span>Language</span>
          <select value={language} onChange={(e) => setLanguage(e.target.value as VoiceLanguage)}>
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={styles.startBtn} onClick={start} disabled={starting || !courseId}>
          <Mic size={18} aria-hidden />
          {starting ? "Connecting…" : "Start talking"}
        </button>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {ended && !error && (
          <p className={styles.muted}>
            Call ended. The transcript is saved in your chats for{" "}
            {course ? <Link href={`/chat/${course.id}`}>{course.name}</Link> : "this course"}.
          </p>
        )}
        <p className={styles.fine}>
          Uses your microphone. 15 minutes a day while LoreBook is in beta. Calls are not recorded; the
          transcript is saved to your chats.
        </p>
      </div>
    </div>
  );
}
