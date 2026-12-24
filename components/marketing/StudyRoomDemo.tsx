"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, Hand, Headphones, Mic, MicOff, MonitorUp, Volume2 } from "lucide-react";
import styles from "./StudyRoomDemo.module.css";

/**
 * A preview of a course study room, for the landing and sign-in pages. The
 * names and material are illustrative; the behaviour (talk and focus
 * channels, raised hand, screen share, channel chat) matches the real room.
 */

const PEOPLE = [
  { name: "Priya", color: "var(--line-red)" },
  { name: "Arun", color: "var(--line-blue)" },
  { name: "Meera", color: "var(--line-teal)" },
  { name: "Sam", color: "var(--line-violet)" },
];

/** One beat of the talk channel: who speaks, and what has happened so far. */
const BEATS = [
  { speaker: 0, lines: 2, hand: false },
  { speaker: 1, lines: 2, hand: false },
  { speaker: 0, lines: 3, hand: true },
  { speaker: 2, lines: 3, hand: false },
];

const CHAT = [
  { who: "Arun", text: "why does entropy go up here?" },
  { who: "Priya", text: "look at eq. 6.2 on my screen" },
  { who: "Meera", text: "got it. quiz after this?" },
];

type Mode = "talk" | "focus";

export function StudyRoomDemo({ compact = false }: { compact?: boolean }) {
  const [mode, setMode] = useState<Mode>("talk");
  const [tick, setTick] = useState(0);
  const roomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Reduced motion: hold on a frame that shows the whole story.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTick(2);
      return;
    }
    // Only run while someone can see it.
    let onScreen = false;
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
    });
    if (roomRef.current) observer.observe(roomRef.current);
    const t = setInterval(() => {
      if (onScreen && document.visibilityState === "visible") setTick((n) => n + 1);
    }, 2200);
    return () => {
      clearInterval(t);
      observer.disconnect();
    };
  }, []);

  const beat = BEATS[tick % BEATS.length];
  const talking = mode === "talk";
  const seconds = 24 * 60 + 8 + Math.floor(tick * 2.2);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <div ref={roomRef} className={styles.room} data-compact={compact} data-mode={mode}>
      <div className={styles.bar}>
        <span className={styles.course}>
          <i aria-hidden /> Thermodynamics
        </span>
        <div className={styles.channels} role="group" aria-label="Preview a channel type">
          <button type="button" aria-pressed={talking} onClick={() => setMode("talk")}>
            <Volume2 size={14} aria-hidden /> Talk
          </button>
          <button type="button" aria-pressed={!talking} onClick={() => setMode("focus")}>
            <Headphones size={14} aria-hidden /> Focus
          </button>
        </div>
      </div>

      <ul className={styles.people}>
        {PEOPLE.map((p, i) => {
          const speaking = talking && beat.speaker === i;
          return (
            <li key={p.name} data-speaking={speaking}>
              <span className={styles.avatar} style={{ background: p.color }}>
                {p.name[0]}
              </span>
              <span className={styles.name}>{p.name}</span>
              {talking && i === 3 && beat.hand ? (
                <Hand size={14} className={styles.hand} aria-label="hand raised" />
              ) : speaking ? (
                <span className={styles.wave} aria-label="speaking">
                  <b /> <b /> <b /> <b />
                </span>
              ) : talking && i < 3 ? (
                <Mic size={13} aria-hidden />
              ) : (
                <MicOff size={13} aria-label="muted" />
              )}
            </li>
          );
        })}
      </ul>

      {talking ? (
        <div className={styles.stage}>
          {!compact && (
            <div className={styles.page}>
              <span className={styles.sharing}>
                <MonitorUp size={12} aria-hidden /> Priya is presenting
              </span>
              <span className={styles.rule} style={{ width: "88%" }} />
              <span className={styles.rule} style={{ width: "72%" }} />
              <span className={styles.equation}>dS ≥ δQ / T</span>
              <span className={styles.rule} style={{ width: "80%" }} />
              <span className={styles.cite}>
                <FileText size={11} aria-hidden /> week6.pdf · p. 14
              </span>
            </div>
          )}
          <ul className={styles.chat}>
            {CHAT.slice(0, compact ? Math.min(beat.lines, 2) : beat.lines).map((m) => (
              <li key={m.text}>
                <b>{m.who}</b> {m.text}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className={styles.focus}>
          <span className={styles.timer}>{clock}</span>
          <span>Mics off. Four people studying quietly.</span>
        </div>
      )}
    </div>
  );
}
