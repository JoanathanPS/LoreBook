"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  BarVisualizer,
  useLocalParticipant,
  useRoomContext,
  useTranscriptions,
  useVoiceAssistant,
} from "@livekit/components-react";
import { BookOpen, Mic, MicOff, PhoneOff, Sigma } from "lucide-react";
import { SimpleMarkdown } from "@/components/study/SimpleMarkdown";
import { VOICE_CARD_TOPIC, type VoiceCard } from "@/lib/voice/types";
import styles from "./voice.module.css";

function stateLabel(state: string, who: string): string {
  switch (state) {
    case "listening":
      return "Listening";
    case "thinking":
      return "Thinking";
    case "speaking":
      return "Speaking";
    case "failed":
      return `The ${who} couldn't join`;
    case "initializing":
    case "idle":
      return `Your ${who} is joining…`;
    default:
      return "Connecting…";
  }
}

function formatTime(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, "0")}`;
}

/** The live call screen, shared by the voice tutor and the viva. Must sit inside <LiveKitRoom>. */
export function VoiceCall({
  title,
  maxSeconds,
  variant = "tutor",
}: {
  title: string;
  maxSeconds: number;
  variant?: "tutor" | "viva";
}) {
  const room = useRoomContext();
  const { state, audioTrack } = useVoiceAssistant();
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const transcriptions = useTranscriptions();
  const [cards, setCards] = useState<VoiceCard[]>([]);
  const [left, setLeft] = useState(maxSeconds);
  const [slow, setSlow] = useState(false);
  const transcriptEnd = useRef<HTMLDivElement>(null);
  const who = variant === "viva" ? "examiner" : "tutor";

  // Cards the agent sends (formulas, sources, viva questions and scores).
  useEffect(() => {
    room.registerTextStreamHandler(VOICE_CARD_TOPIC, async (reader) => {
      try {
        const card = JSON.parse(await reader.readAll()) as VoiceCard;
        setCards((prev) => [...prev, card].slice(-40));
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
  const question = [...cards].reverse().find((c) => c.kind === "question");
  const graded = cards.filter((c) => c.kind === "graded");

  return (
    <div className={styles.call}>
      <div className={styles.stage}>
        <p className={styles.course}>{title}</p>
        <div className={styles.orb} data-state={state}>
          <BarVisualizer state={state} trackRef={audioTrack} barCount={5} className={styles.bars} />
        </div>
        <p className={styles.state} aria-live="polite">
          {stateLabel(state, who)}
        </p>
        {!joined && slow && <p className={styles.muted}>Waking the {who} up, this can take up to 20 seconds.</p>}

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
          <span className={styles.timer} title={variant === "viva" ? "Time left in the viva" : "Time left today"}>
            {formatTime(Math.max(0, left))}
          </span>
          <button
            type="button"
            className={styles.end}
            onClick={() => room.disconnect()}
            aria-label={variant === "viva" ? "End viva" : "End call"}
          >
            <PhoneOff size={20} />
          </button>
        </div>
      </div>

      <aside className={styles.side}>
        {question?.kind === "question" && (
          <section className={styles.card} aria-label="Current question">
            <h2>
              Question {question.number} of {question.total}
              {question.followUp ? " · follow-up" : ""}
            </h2>
            <p className={styles.question}>{question.question}</p>
          </section>
        )}

        {graded.length > 0 && (
          <ol className={styles.scores} aria-label="Scores so far">
            {graded.map((g) =>
              g.kind === "graded" ? (
                <li key={g.id} data-verdict={g.verdict}>
                  Q{g.number}: {Number(g.score.toFixed(1))}/{g.max}
                </li>
              ) : null,
            )}
          </ol>
        )}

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
