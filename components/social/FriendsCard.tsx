"use client";

import { useState, useTransition } from "react";
import { Flame, QrCode as QrIcon, UserPlus, Users } from "lucide-react";
import { QrCode } from "@/components/live/QrCode";
import { removeFriend, respondToFriend, sendFriendRequest } from "@/lib/actions/social";
import { track } from "@/lib/analytics/track";
import type { FriendRow } from "@/lib/social/load";
import { CopyLink } from "./CopyLink";
import styles from "./social.module.css";

function label(f: FriendRow) {
  return f.display_name || (f.username ? `@${f.username}` : "LoreBook user");
}

export function FriendsCard({
  friends: savedFriends,
  username,
  siteUrl,
  cardClass,
  titleClass,
}: {
  friends: FriendRow[];
  username: string | null;
  siteUrl: string;
  cardClass: string;
  titleClass: string;
}) {
  const [friends, setFriends] = useState(savedFriends);
  const [query, setQuery] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [pending, start] = useTransition();

  const incoming = friends.filter((f) => f.kind === "incoming");
  const outgoing = friends.filter((f) => f.kind === "outgoing");
  const accepted = friends.filter((f) => f.kind === "friend");
  const link = username ? `${siteUrl}/f/${username}` : null;

  function add(e: React.FormEvent) {
    e.preventDefault();
    const name = query.trim();
    if (!name) return;
    start(async () => {
      const res = await sendFriendRequest(name);
      if (res.friends) setFriends(res.friends);
      setMsg(res.message ? { ok: res.ok, text: res.message } : null);
      if (res.ok) {
        setQuery("");
        track("friend_request_sent", { via: "username" });
      }
    });
  }

  function respond(id: string, accept: boolean) {
    start(async () => {
      const res = await respondToFriend(id, accept);
      if (res.friends) setFriends(res.friends);
      if (res.ok) track(accept ? "friend_accepted" : "friend_declined");
      else if (res.message) setMsg({ ok: false, text: res.message });
    });
  }

  function remove(id: string) {
    start(async () => {
      const res = await removeFriend(id);
      if (res.friends) setFriends(res.friends);
      if (!res.ok && res.message) setMsg({ ok: false, text: res.message });
    });
  }

  return (
    <section className={cardClass} id="friends">
      <div className={titleClass}>
        <Users size={18} className="text-primary" />
        <span>Friends</span>
      </div>

      {!username ? (
        <p className={styles.desc}>Save a username above to add friends.</p>
      ) : (
        <>
          <form className={styles.actions} onSubmit={add}>
            <span className={styles.prefixed} style={{ flex: "1 1 14rem" }}>
              <span>@</span>
              <input
                className={styles.input}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="their username"
                aria-label="Friend's username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={21}
              />
            </span>
            <button className={styles.btn} type="submit" disabled={pending || !query.trim()}>
              <UserPlus size={16} />
              Add
            </button>
          </form>
          {msg && (
            <span className={msg.ok ? styles.ok : styles.err} role="status">
              {msg.text}
            </span>
          )}

          {link && (
            <div className={styles.section}>
              <span className={styles.sectionLabel}>Your friend link</span>
              <CopyLink url={link} shareText="Add me on LoreBook" event="friend_link_shared" />
              <div className={styles.actions}>
                <button type="button" className={styles.ghost} onClick={() => setShowQr((v) => !v)}>
                  <QrIcon size={15} />
                  {showQr ? "Hide QR" : "Show QR"}
                </button>
              </div>
              {showQr && <QrCode value={link} size={180} className={styles.qr} />}
            </div>
          )}
        </>
      )}

      {incoming.length > 0 && (
        <div className={styles.section}>
          <span className={styles.sectionLabel}>Requests</span>
          <ul className={styles.list}>
            {incoming.map((f) => (
              <li key={f.id} className={styles.person}>
                <span className={styles.avatar} aria-hidden>
                  {label(f).replace("@", "").slice(0, 1)}
                </span>
                <span className={styles.who}>
                  <span className={styles.name}>{label(f)}</span>
                  <span className={styles.meta}>{f.college ?? (f.username ? `@${f.username}` : "")}</span>
                </span>
                <button type="button" className={styles.btn} disabled={pending} onClick={() => respond(f.id, true)}>
                  Accept
                </button>
                <button type="button" className={styles.ghost} disabled={pending} onClick={() => respond(f.id, false)}>
                  Decline
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.section}>
        <span className={styles.sectionLabel}>
          {accepted.length === 0 ? "No friends yet" : `${accepted.length} friend${accepted.length === 1 ? "" : "s"}`}
        </span>
        {accepted.length === 0 ? (
          <p className={styles.desc}>Send your link to a classmate. Friends see each other&rsquo;s streak.</p>
        ) : (
          <ul className={styles.list}>
            {accepted.map((f) => (
              <li key={f.id} className={styles.person}>
                <span className={styles.avatar} aria-hidden>
                  {label(f).replace("@", "").slice(0, 1)}
                </span>
                <span className={styles.who}>
                  <span className={styles.name}>{label(f)}</span>
                  <span className={styles.meta}>
                    {f.studying ? `Studying ${f.studying}` : (f.college ?? (f.username ? `@${f.username}` : ""))}
                  </span>
                </span>
                {f.current_streak !== null && (
                  <span className={styles.streak} title="Day streak">
                    <Flame size={15} color="var(--primary)" aria-hidden />
                    {f.current_streak}
                  </span>
                )}
                <button
                  type="button"
                  className={styles.ghost}
                  disabled={pending}
                  onClick={() => {
                    if (confirm(`Remove ${label(f)} from friends?`)) remove(f.id);
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {outgoing.length > 0 && (
        <div className={styles.section}>
          <span className={styles.sectionLabel}>Waiting on them</span>
          <ul className={styles.list}>
            {outgoing.map((f) => (
              <li key={f.id} className={styles.person}>
                <span className={styles.avatar} aria-hidden>
                  {label(f).replace("@", "").slice(0, 1)}
                </span>
                <span className={styles.who}>
                  <span className={styles.name}>{label(f)}</span>
                </span>
                <button type="button" className={styles.ghost} disabled={pending} onClick={() => remove(f.id)}>
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
