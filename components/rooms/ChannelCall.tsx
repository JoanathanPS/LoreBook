"use client";

import { useEffect, useRef, useState } from "react";
import {
  useChat,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useSpeakingParticipants,
  useTracks,
  VideoTrack,
  isTrackReference,
} from "@livekit/components-react";
import { ConnectionState, Track, type Participant } from "livekit-client";
import { EyeOff, Hand, Headphones, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Send, Volume2 } from "lucide-react";
import type { ChannelKind } from "@/lib/rooms/types";
import { initials } from "./StudyRoom";
import styles from "./rooms.module.css";

type ModAction = "mute" | "stopPresenting" | "lowerHand" | "remove";

const PRIVATE_KEY = "lb_room_private";

function isGuest(p: Participant): boolean {
  try {
    return JSON.parse(p.metadata || "{}").guest === true;
  } catch {
    return false;
  }
}

function clock(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/** Inside a LiveKitRoom: the stage (presenter or people), controls, and channel chat. */
export function ChannelCall({
  channel,
  isOwner,
  canPresent = true,
  onModerate,
}: {
  channel: { id: string; name: string; kind: ChannelKind };
  isOwner: boolean;
  /** False for anonymous guests: their token has no screen-share grant. */
  canPresent?: boolean;
  onModerate: (action: ModAction, identity: string) => Promise<boolean>;
}) {
  const room = useRoomContext();
  const state = useConnectionState();
  const participants = useParticipants();
  const speaking = new Set(useSpeakingParticipants().map((p) => p.identity));
  const { localParticipant, isMicrophoneEnabled, isScreenShareEnabled } = useLocalParticipant();
  const screens = useTracks([{ source: Track.Source.ScreenShare, withPlaceholder: false }]);
  const presenter = screens.find(isTrackReference);
  const someoneElsePresenting = !!presenter && presenter.participant.identity !== localParticipant.identity;
  const [hand, setHand] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const canShare =
    canPresent && channel.kind === "talk" && typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

  useEffect(() => {
    if (state !== ConnectionState.Connected) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [state]);

  // The owner can lower your hand from their side; follow it.
  const myHandAttr = localParticipant.attributes?.hand === "1";
  useEffect(() => setHand(myHandAttr), [myHandAttr]);

  // Privacy mode is remembered per browser and applied as soon as you join.
  useEffect(() => {
    if (state !== ConnectionState.Connected) return;
    if (window.localStorage.getItem(PRIVATE_KEY) === "1") {
      setIsPrivate(true);
      void localParticipant.setAttributes({ private: "1" }).catch(() => undefined);
    }
  }, [state, localParticipant]);

  async function togglePrivate() {
    const next = !isPrivate;
    setIsPrivate(next);
    window.localStorage.setItem(PRIVATE_KEY, next ? "1" : "0");
    await localParticipant.setAttributes({ private: next ? "1" : "" }).catch(() => setIsPrivate(!next));
  }

  async function toggleMic() {
    setProblem(null);
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch {
      setProblem("Couldn't use your microphone. Check the browser's mic permission.");
    }
  }

  async function togglePresent() {
    setProblem(null);
    try {
      if (isScreenShareEnabled) {
        await localParticipant.setScreenShareEnabled(false);
        return;
      }
      await localParticipant.setScreenShareEnabled(true, {
        audio: !isPrivate,
        selfBrowserSurface: "exclude",
        // Private mode nudges the picker towards a window and never shares the whole screen.
        video: isPrivate ? { displaySurface: "window" } : true,
        systemAudio: isPrivate ? "exclude" : "include",
      });
      if (isPrivate) {
        const pub = localParticipant.getTrackPublication(Track.Source.ScreenShare);
        const surface = (pub?.track?.mediaStreamTrack.getSettings() as { displaySurface?: string } | undefined)
          ?.displaySurface;
        if (surface === "monitor") {
          await localParticipant.setScreenShareEnabled(false);
          setProblem("Private mode: share a window or a tab, not your whole screen.");
        }
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name !== "NotAllowedError" && name !== "AbortError") setProblem("Couldn't share your screen.");
    }
  }

  async function toggleHand() {
    const next = !hand;
    setHand(next);
    await localParticipant.setAttributes({ hand: next ? "1" : "" }).catch(() => setHand(!next));
  }

  const others = participants.filter((p) => p.identity !== localParticipant.identity);
  const ordered = [localParticipant as Participant, ...others];

  return (
    <div className={styles.callGrid}>
      <section className={styles.stageWrap} aria-label={`#${channel.name}`}>
        <header className={styles.callHead}>
          <span className={styles.callTitle}>
            {channel.kind === "focus" ? <Headphones size={16} /> : <Volume2 size={16} />}
            {channel.name}
          </span>
          <span className={styles.fine}>
            {state === ConnectionState.Connected
              ? `${participants.length} here · ${clock(seconds)}`
              : state === ConnectionState.Reconnecting
                ? "Reconnecting…"
                : "Connecting…"}
          </span>
        </header>

        {channel.kind === "focus" && (
          <p className={styles.focusNote}>
            Focus channel: study together quietly. Unmute only if you need to ask something.
          </p>
        )}

        {presenter ? (
          <div className={styles.presenter}>
            <VideoTrack trackRef={presenter} className={styles.screen} />
            <p className={styles.presenterLabel}>
              <MonitorUp size={14} /> {presenter.participant.name || "Someone"} is presenting
              {isOwner && someoneElsePresenting && (
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={() => onModerate("stopPresenting", presenter.participant.identity)}
                >
                  Stop their screen share
                </button>
              )}
            </p>
            <ul className={styles.strip}>
              {ordered.map((p) => (
                <li key={p.identity} className={styles.chip} data-speaking={speaking.has(p.identity)}>
                  <span className={styles.avatarSm}>{initials(p.name || "Student")}</span>
                  {p.identity === localParticipant.identity ? "You" : p.name}
                  {p.attributes?.hand === "1" && <Hand size={12} aria-label="hand raised" />}
                  {!p.isMicrophoneEnabled && <MicOff size={12} className={styles.dim} aria-label="muted" />}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ul className={styles.tiles}>
            {ordered.map((p) => {
              const me = p.identity === localParticipant.identity;
              const raised = p.attributes?.hand === "1";
              return (
                <li key={p.identity} className={styles.tile} data-speaking={speaking.has(p.identity)}>
                  <span className={styles.avatar}>{initials(p.name || "Student")}</span>
                  <span className={styles.tileName}>
                    {me ? "You" : p.name || "Student"}
                    {!me && isGuest(p) && <span className={styles.guestTag}>guest</span>}
                    {raised && <Hand size={14} aria-label="hand raised" className={styles.hand} />}
                    {!p.isMicrophoneEnabled && <MicOff size={14} className={styles.dim} aria-label="muted" />}
                  </span>
                  {isOwner && !me && (
                    <span className={styles.modRow}>
                      {p.isMicrophoneEnabled && (
                        <button type="button" onClick={() => onModerate("mute", p.identity)}>
                          Mute
                        </button>
                      )}
                      {raised && (
                        <button type="button" onClick={() => onModerate("lowerHand", p.identity)}>
                          Lower hand
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Remove ${p.name || "this person"} from the channel?`)) {
                            void onModerate("remove", p.identity);
                          }
                        }}
                      >
                        Remove
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {problem && (
          <p className={styles.notice} role="alert">
            {problem}
          </p>
        )}

        <div className={styles.controls}>
          <button
            type="button"
            className={styles.ctrl}
            data-on={isMicrophoneEnabled}
            onClick={toggleMic}
            aria-pressed={isMicrophoneEnabled}
          >
            {isMicrophoneEnabled ? <Mic size={18} /> : <MicOff size={18} />}
            {isMicrophoneEnabled ? "Mute" : "Unmute"}
          </button>
          {canShare && (
            <button
              type="button"
              className={styles.ctrl}
              data-on={isScreenShareEnabled}
              onClick={togglePresent}
              disabled={someoneElsePresenting}
              aria-pressed={isScreenShareEnabled}
              title={someoneElsePresenting ? "Someone is already presenting" : undefined}
            >
              {isScreenShareEnabled ? <MonitorX size={18} /> : <MonitorUp size={18} />}
              {isScreenShareEnabled ? "Stop presenting" : "Present"}
            </button>
          )}
          <button
            type="button"
            className={styles.ctrl}
            data-on={isPrivate}
            onClick={togglePrivate}
            aria-pressed={isPrivate}
            title="Hide you from the channel list and room counts, and share only a window or tab"
          >
            <EyeOff size={18} />
            {isPrivate ? "Private on" : "Private"}
          </button>
          <button type="button" className={styles.ctrl} data-on={hand} onClick={toggleHand} aria-pressed={hand}>
            <Hand size={18} />
            {hand ? "Lower hand" : "Raise hand"}
          </button>
          <button type="button" className={styles.leave} onClick={() => room.disconnect()}>
            <PhoneOff size={18} />
            Leave
          </button>
        </div>
      </section>

      <ChannelChat />
    </div>
  );
}

/** Text chat for the people in this channel. Not saved: it's gone when the call ends. */
function ChannelChat() {
  const { chatMessages, send, isSending } = useChat();
  const [text, setText] = useState("");
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [chatMessages.length]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const msg = text.trim();
    if (!msg) return;
    setText("");
    await send(msg).catch(() => setText(msg));
  }

  return (
    <section className={styles.chat} aria-label="Channel chat">
      <h2 className={styles.chatHead}>Chat</h2>
      <ol className={styles.messages} ref={listRef} aria-live="polite">
        {chatMessages.length === 0 && <li className={styles.fine}>Links, formulas, questions. Gone when the call ends.</li>}
        {chatMessages.map((m) => (
          <li key={m.id}>
            <strong>{m.from?.isLocal ? "You" : m.from?.name || "Someone"}</strong> {m.message}
          </li>
        ))}
      </ol>
      <form onSubmit={submit} className={styles.chatForm}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Message the channel"
          aria-label="Message the channel"
          maxLength={500}
        />
        <button type="submit" disabled={isSending || !text.trim()} aria-label="Send">
          <Send size={16} />
        </button>
      </form>
    </section>
  );
}
