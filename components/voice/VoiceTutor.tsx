"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  BarVisualizer,
  LiveKitRoom,
  RoomAudioRenderer,
  useLocalParticipant,
  useRoomContext,
  useTranscriptions,
  useVoiceAssistant,
} from "@livekit/components-react";
import { BookOpen, Mic, MicOff, PhoneOff, Sigma } from "lucide-react";
import { SimpleMarkdown } from "@/components/study/SimpleMarkdown";
import { VOICE_CARD_TOPIC, type VoiceCard, type VoiceLanguage } from "@/lib/voice/types";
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

const LANGUAGES: { value: VoiceLanguage; label: string }[] = [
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
        <Call courseName={course?.name ?? "your course"} maxSeconds={conn.maxSeconds} />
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

const STATE_LABEL: Record<string, string> = {
  disconnected: "Connecting…",
  connecting: "Connecting…",
  "pre-connect-buffering": "Connecting…",
  initializing: "Your tutor is joining…",
  idle: "Your tutor is joining…",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  failed: "Tutor couldn't join",
};

function formatTime(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, "0")}`;
}

function Call({ courseName, maxSeconds }: { courseName: string; maxSeconds: number }) {
  const room = useRoomContext();
  const { state, audioTrack } = useVoiceAssistant();
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const transcriptions = useTranscriptions();
  const [cards, setCards] = useState<VoiceCard[]>([]);
  const [left, setLeft] = useState(maxSeconds);
  const [slow, setSlow] = useState(false);
  const transcriptEnd = useRef<HTMLDivElement>(null);

  // Cards the agent sends (formulas, sources).
  useEffect(() => {
    room.registerTextStreamHandler(VOICE_CARD_TOPIC, async (reader) => {
      try {
        const card = JSON.parse(await reader.readAll()) as VoiceCard;
        setCards((prev) => [...prev, card].slice(-12));
      } catch {
        // Ignore malformed cards.
      }
    });
    return () => room.unregisterTextStreamHandler(VOICE_CARD_TOPIC);
  }, [room]);

  useEffect(() => {
    const t = setInterval(() => setLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, []);

  // The free LiveKit plan can take 10-20 s to wake the agent after a quiet spell.
  const joined = state === "listening" || state === "thinking" || state === "speaking";
  useEffect(() => {
    if (joined) return;
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, [joined]);

  const lines = useMemo(
    () =>
      transcriptions
        .filter((t) => t.text.trim())
        .map((t) => ({
          id: t.streamInfo.id,
          me: t.participantInfo.identity === localParticipant.identity,
          text: t.text,
        })),
    [transcriptions, localParticipant.identity],
  );

  useEffect(() => {
    transcriptEnd.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [lines.length]);

  const board = cards.filter((c) => c.kind === "board").slice(-3).reverse();
  const sources = [...cards].reverse().find((c) => c.kind === "sources");

  return (
    <div className={styles.call}>
      <div className={styles.stage}>
        <p className={styles.course}>{courseName}</p>
        <div className={styles.orb} data-state={state}>
          <BarVisualizer state={state} trackRef={audioTrack} barCount={5} className={styles.bars} />
        </div>
        <p className={styles.state} aria-live="polite">
          {STATE_LABEL[state] ?? state}
        </p>
        {!joined && slow && <p className={styles.muted}>Waking the tutor up, this can take up to 20 seconds.</p>}

        <div className={styles.controls}>
          <button
            type="button"
            className={styles.ctrl}
            data-off={!isMicrophoneEnabled}
            onClick={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
            aria-label={isMicrophoneEnabled ? "Mute microphone" : "Unmute microphone"}
          >
            {isMicrophoneEnabled ? <Mic size={20} /> : <MicOff size={20} />}
          </button>
          <span className={styles.timer} title="Time left today">
            {formatTime(Math.max(0, left))}
          </span>
          <button type="button" className={styles.end} onClick={() => room.disconnect()} aria-label="End call">
            <PhoneOff size={20} />
          </button>
        </div>
      </div>

      <aside className={styles.side}>
        {board.length > 0 && (
          <section className={styles.cards} aria-label="On screen">
            {board.map((c) =>
              c.kind === "board" ? (
                <article key={c.id} className={styles.card}>
                  <h2>
                    <Sigma size={14} aria-hidden /> {c.title}
                  </h2>
                  <SimpleMarkdown text={c.body} />
                </article>
              ) : null,
            )}
          </section>
        )}

        {sources?.kind === "sources" && (
          <section className={styles.sources} aria-label="From your notes">
            <h2>
              <BookOpen size={14} aria-hidden /> From your notes
            </h2>
            <ul>
              {sources.sources.map((s) => (
                <li key={`${s.documentId}-${s.index}`}>
                  <Link
                    href={`/document/${s.documentId}${s.pageRef ? `?page=${s.pageRef}` : ""}`}
                    target="_blank"
                  >
                    {s.documentTitle}
                    {s.pageRef ? `, p. ${s.pageRef}` : ""}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className={styles.transcript} aria-label="Transcript">
          {lines.length === 0 ? (
            <p className={styles.muted}>The conversation shows up here.</p>
          ) : (
            lines.map((l) => (
              <p key={l.id} className={l.me ? styles.me : styles.tutor}>
                {l.text}
              </p>
            ))
          )}
          <div ref={transcriptEnd} />
        </section>
      </aside>
    </div>
  );
}
