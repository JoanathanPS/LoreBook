"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LiveKitRoom, RoomAudioRenderer, StartAudio } from "@livekit/components-react";
import { DisconnectReason } from "livekit-client";
import { Check, Copy, Hand, Headphones, Link2, MicOff, MonitorUp, Plus, Trash2, Volume2 } from "lucide-react";
import type { ChannelKind, RoomChannel, RoomPresence } from "@/lib/rooms/types";
import { ChannelCall } from "./ChannelCall";
import styles from "./rooms.module.css";

interface Connection {
  serverUrl: string;
  token: string;
  channel: { id: string; name: string; kind: ChannelKind };
  canPresent: boolean;
}

/** A course's study room: channel list with who's in each, and the call you're in. */
export function StudyRoom(props: {
  courseId: string;
  courseName: string;
  isOwner: boolean;
  initialChannels: RoomChannel[];
  initialPresence: RoomPresence;
  /** From ?ch=: join this channel straight away (call links land here for members). */
  autoJoinChannelId?: string | null;
}) {
  const { courseId, isOwner } = props;
  const [channels, setChannels] = useState(props.initialChannels);
  const [presence, setPresence] = useState(props.initialPresence);
  const [conn, setConn] = useState<Connection | null>(null);
  const [joining, setJoining] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<ChannelKind>("talk");

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/rooms/${courseId}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { channels: RoomChannel[]; presence: RoomPresence };
    setChannels(data.channels);
    setPresence(data.presence);
  }, [courseId]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 8000);
    return () => clearInterval(t);
  }, [refresh]);

  const autoJoined = useRef(false);
  useEffect(() => {
    if (autoJoined.current || !props.autoJoinChannelId) return;
    autoJoined.current = true;
    const c = props.initialChannels.find((x) => x.id === props.autoJoinChannelId);
    if (c) void join(c);
    // Runs once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function join(channel: RoomChannel) {
    if (conn?.channel.id === channel.id || joining) return;
    setNotice(null);
    setJoining(channel.id);
    try {
      const res = await fetch("/api/rooms/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channelId: channel.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Couldn't join.");
      setConn(data as Connection);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Couldn't join.");
    } finally {
      setJoining(null);
    }
  }

  const moderate = useCallback(
    async (body: Record<string, string>) => {
      const res = await fetch(`/api/rooms/${courseId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setNotice(data.error ?? "That didn't work.");
      void refresh();
      return res.ok;
    },
    [courseId, refresh],
  );

  async function addChannel(e: React.FormEvent) {
    e.preventDefault();
    if (await moderate({ action: "addChannel", name: newName, kind: newKind })) {
      setNewName("");
      setAdding(false);
    }
  }

  async function deleteChannel(c: RoomChannel) {
    if (!window.confirm(`Delete #${c.name}? Anyone in it will be disconnected.`)) return;
    if (conn?.channel.id === c.id) setConn(null);
    await moderate({ action: "deleteChannel", channelId: c.id });
  }

  return (
    <div className={styles.room}>
      <aside className={styles.side} aria-label="Channels">
        <div className={styles.sideHead}>
          <Link href="/rooms" className={styles.back}>
            ← Study rooms
          </Link>
          <h1 className={styles.courseName}>{props.courseName}</h1>
          {isOwner && (
            <CallLinkButton
              courseId={courseId}
              channelId={conn?.channel.id ?? channels.find((c) => c.kind === "talk")?.id ?? channels[0]?.id ?? null}
            />
          )}
        </div>

        <p className={styles.sectionLabel}>Voice channels</p>
        <ul className={styles.channels}>
          {channels.map((c) => {
            const people = presence[c.id] ?? [];
            const here = conn?.channel.id === c.id;
            return (
              <li key={c.id}>
                <div className={styles.channelRow} data-active={here}>
                  <button
                    type="button"
                    className={styles.channelBtn}
                    onClick={() => join(c)}
                    disabled={joining !== null}
                    aria-label={`Join ${c.name}`}
                  >
                    {c.kind === "focus" ? <Headphones size={16} /> : <Volume2 size={16} />}
                    <span>{c.name}</span>
                    {joining === c.id && <span className={styles.fine}>joining…</span>}
                  </button>
                  {isOwner && (
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => deleteChannel(c)}
                      aria-label={`Delete ${c.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
                {people.length > 0 && (
                  <ul className={styles.people}>
                    {people.map((p) => (
                      <li key={p.identity}>
                        <span className={styles.avatarSm}>{initials(p.name)}</span>
                        <span className={styles.personName}>{p.name}</span>
                        {p.presenting && <MonitorUp size={13} aria-label="presenting" />}
                        {p.hand && <Hand size={13} aria-label="hand raised" />}
                        {!p.micOn && <MicOff size={13} aria-label="muted" className={styles.dim} />}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>

        {isOwner &&
          (adding ? (
            <form onSubmit={addChannel} className={styles.addForm}>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Channel name"
                maxLength={40}
                aria-label="Channel name"
                autoFocus
                required
              />
              <select value={newKind} onChange={(e) => setNewKind(e.target.value as ChannelKind)} aria-label="Channel type">
                <option value="talk">Talk (mics on, screen share)</option>
                <option value="focus">Focus (mics off, silent co-study)</option>
              </select>
              <div className={styles.row}>
                <button type="submit" className={styles.primary}>
                  Add
                </button>
                <button type="button" className={styles.ghost} onClick={() => setAdding(false)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <button type="button" className={styles.addBtn} onClick={() => setAdding(true)}>
              <Plus size={14} /> Add channel
            </button>
          ))}
      </aside>

      <main className={styles.main}>
        {notice && (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        )}
        {conn ? (
          <LiveKitRoom
            key={conn.channel.id}
            serverUrl={conn.serverUrl}
            token={conn.token}
            connect
            audio={false}
            video={false}
            onDisconnected={(reason) => {
              setConn(null);
              if (reason === DisconnectReason.PARTICIPANT_REMOVED) setNotice("The course owner removed you from the channel.");
              else if (reason === DisconnectReason.ROOM_DELETED) setNotice("That channel was deleted.");
              void refresh();
            }}
            onError={(err) => setNotice(err.message)}
            className={styles.call}
          >
            <ChannelCall
              channel={conn.channel}
              isOwner={isOwner}
              canPresent={conn.canPresent}
              onModerate={(action, identity) => moderate({ action, channelId: conn.channel.id, identity })}
            />
            <RoomAudioRenderer />
            <StartAudio label="Tap to hear the room" className={styles.startAudio} />
          </LiveKitRoom>
        ) : (
          <div className={styles.empty}>
            <h2>Pick a channel to join</h2>
            <p className={styles.muted}>
              Everyone in {props.courseName} can drop in. Talk channels have open mics and screen share for
              presenting. Focus channels start muted for quiet co-study.
            </p>
            <p className={styles.fine}>
              Only people in this course can join.
              {isOwner ? " Share a call link: classmates can hop in first and join the course from inside the call." : ""}
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

/** Owner: copy a link that drops people straight into a channel's call. */
function CallLinkButton({ courseId, channelId }: { courseId: string; channelId: string | null }) {
  // One link per hour is plenty; links expire after 6 hours.
  const [invite, setInvite] = useState<{ id: string; at: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function copy() {
    if (!channelId || busy) return;
    setBusy(true);
    setError(null);
    try {
      let id = invite && Date.now() - invite.at < 3600_000 ? invite.id : null;
      if (!id) {
        const res = await fetch(`/api/rooms/${courseId}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "callLink" }),
        });
        const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
        if (!res.ok || !data.id) throw new Error(data.error ?? "Couldn't make a link.");
        id = data.id;
        setInvite({ id, at: Date.now() });
      }
      const link = `${window.location.origin}/call/${id}?ch=${channelId}`;
      if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title: "Join my study call", url: link }).catch(() => undefined);
      } else {
        await navigator.clipboard.writeText(link);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't copy the link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.callLink}>
      <button type="button" className={styles.ghostBtn} onClick={copy} disabled={!channelId || busy}>
        {copied ? <Check size={14} /> : busy ? <Link2 size={14} /> : <Copy size={14} />}
        {copied ? "Link copied" : "Copy call link"}
      </button>
      <span className={styles.fine}>Works only while someone is in the call. Expires in 6 hours.</span>
      {error && (
        <span className={styles.fine} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
