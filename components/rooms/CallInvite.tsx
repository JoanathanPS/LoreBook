"use client";

import { useState } from "react";
import Link from "next/link";
import { LiveKitRoom, RoomAudioRenderer, StartAudio } from "@livekit/components-react";
import { DisconnectReason } from "livekit-client";
import { BookOpen, Headphones, Volume2 } from "lucide-react";
import type { ChannelKind, RoomChannel } from "@/lib/rooms/types";
import { ChannelCall } from "./ChannelCall";
import styles from "./rooms.module.css";

interface Connection {
  serverUrl: string;
  token: string;
  channel: { id: string; name: string; kind: ChannelKind };
  canPresent: boolean;
}

/** Call link landing: pick a channel, hop in, and get offered the course. */
export function CallInvite(props: {
  inviteId: string;
  courseName: string;
  channels: RoomChannel[];
  counts: Record<string, number>;
  initialChannelId: string | null;
  signedInName: string;
}) {
  const [channelId, setChannelId] = useState(props.initialChannelId ?? "");
  const [conn, setConn] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(false);
  const joinHref = `/join/${props.inviteId}`;

  async function join(e?: React.FormEvent) {
    e?.preventDefault();
    if (!channelId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/rooms/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channelId, invite: props.inviteId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Couldn't join the call.");
      setLeft(false);
      setConn(data as Connection);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't join the call.");
    } finally {
      setBusy(false);
    }
  }

  if (conn) {
    return (
      <div className={styles.guestRoom}>
        <div className={styles.guestBar}>
          <span>
            You&apos;re a guest in <strong>{props.courseName}</strong>. Join the course to get its notes, quizzes and
            flashcards, and come back to this room any time.
          </span>
          <Link href={joinHref} target="_blank" rel="noopener" className={styles.primary}>
            <BookOpen size={15} /> Join the course
          </Link>
        </div>
        <LiveKitRoom
          serverUrl={conn.serverUrl}
          token={conn.token}
          connect
          audio={false}
          video={false}
          onDisconnected={(reason) => {
            setConn(null);
            setLeft(true);
            if (reason === DisconnectReason.PARTICIPANT_REMOVED) setError("The course owner removed you from the call.");
          }}
          onError={(err) => setError(err.message)}
          className={styles.call}
        >
          <ChannelCall
            channel={conn.channel}
            isOwner={false}
            canPresent={conn.canPresent}
            onModerate={async () => false}
          />
          <RoomAudioRenderer />
          <StartAudio label="Tap to hear the room" className={styles.startAudio} />
        </LiveKitRoom>
      </div>
    );
  }

  if (props.channels.length === 0) {
    return (
      <div className={styles.callPage}>
        <div className={styles.callCard}>
          <p className={styles.kicker}>Study room · LoreBook</p>
          <h1 className={styles.title}>{left ? "The call has ended" : "Nobody's in the call right now"}</h1>
          <p className={styles.muted}>
            This link works while someone from {props.courseName} is in the call. Ask them to hop in, then check again.
            Or join the course to get its notes and use the room any time.
          </p>
          <button type="button" className={styles.joinBtn} onClick={() => window.location.reload()}>
            Check again
          </button>
          <Link href={joinHref} className={styles.ghost}>
            Join the course
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.callPage}>
      <form className={styles.callCard} onSubmit={join}>
        <p className={styles.kicker}>Study room · LoreBook</p>
        <h1 className={styles.title}>{left ? "You left the call" : `Join the ${props.courseName} call`}</h1>
        {left ? (
          <p className={styles.muted}>
            Want the notes too? Join the course to study with the same group and drop into this room whenever.
          </p>
        ) : (
          <p className={styles.muted}>Voice only. No camera. You can join the course from inside the call.</p>
        )}

        <p className={styles.fine}>Joining as {props.signedInName}</p>

        <fieldset className={styles.channelPick}>
          <legend>Channel</legend>
          {props.channels.map((c) => (
            <label key={c.id} data-checked={c.id === channelId}>
              <input
                type="radio"
                name="channel"
                value={c.id}
                checked={c.id === channelId}
                onChange={() => setChannelId(c.id)}
              />
              {c.kind === "focus" ? <Headphones size={15} /> : <Volume2 size={15} />}
              <span>{c.name}</span>
              <span className={styles.fine}>
                {props.counts[c.id] ?? 0} here
              </span>
            </label>
          ))}
        </fieldset>

        {error && (
          <p className={styles.notice} role="alert">
            {error}
          </p>
        )}

        <button type="submit" className={styles.joinBtn} disabled={busy || !channelId}>
          {busy ? "Joining…" : left ? "Rejoin the call" : "Join the call"}
        </button>
        {left && (
          <Link href={joinHref} className={styles.ghost}>
            Join the course
          </Link>
        )}
      </form>
    </div>
  );
}
