"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { AtSign, ExternalLink } from "lucide-react";
import { saveProfile, suggestColleges, type ActionResult } from "@/lib/actions/social";
import { track } from "@/lib/analytics/track";
import type { MyProfile } from "@/lib/social/load";
import styles from "./social.module.css";

const VISIBILITY_HINT: Record<MyProfile["visibility"], string> = {
  private: "Friends see your username only.",
  friends: "Friends see your streak and what you're studying.",
  public: "Same as friends for now. A public profile page is coming.",
};

export function ProfileCard({
  profile,
  suggestedUsername,
  suggestedName,
  suggestedCollege,
  cardClass,
  titleClass,
}: {
  profile: MyProfile;
  suggestedUsername: string;
  suggestedName: string;
  suggestedCollege: string;
  cardClass: string;
  titleClass: string;
}) {
  const [state, setState] = useState<ActionResult>({ ok: false, message: null });
  const [pending, setPending] = useState(false);
  const [visibility, setVisibility] = useState<MyProfile["visibility"]>(profile.visibility);
  const [college, setCollege] = useState(profile.college ?? suggestedCollege);
  const [options, setOptions] = useState<string[]>([]);
  const listId = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstSave = !profile.username;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    const res = await saveProfile(new FormData(e.currentTarget)).catch(() => ({
      ok: false,
      message: "Couldn't reach LoreBook. Try again.",
      username: undefined,
      college: undefined,
    }));
    setPending(false);
    setState(res);
    if (!res.ok) return;
    track(firstSave ? "profile_created" : "profile_updated", { visibility });
    if (res.college !== undefined) setCollege(res.college);
    // The friend link, profile link and leaderboard on this page all carry the username.
    if (res.username !== profile.username) window.location.reload();
  }

  function onCollege(v: string) {
    setCollege(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      suggestColleges(v).then(setOptions).catch(() => setOptions([]));
    }, 250);
  }

  return (
    <section className={cardClass} id="profile">
      <div className={titleClass}>
        <AtSign size={18} className="text-primary" />
        <span>Your profile</span>
      </div>
      {firstSave && (
        <p className={styles.desc}>Pick a username so friends can find you. Your email stays private.</p>
      )}
      <form onSubmit={save} className={styles.form}>
        <div className={styles.row}>
          <label className={styles.field}>
            Username
            <span className={styles.prefixed}>
              <span>@</span>
              <input
                className={styles.input}
                name="username"
                defaultValue={profile.username ?? suggestedUsername}
                required
                minLength={3}
                maxLength={20}
                pattern="[a-zA-Z0-9_]{3,20}"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </span>
          </label>
          <label className={styles.field}>
            Display name
            <input
              className={styles.input}
              name="display_name"
              defaultValue={profile.display_name ?? suggestedName}
              maxLength={40}
            />
          </label>
        </div>
        <div className={styles.row}>
          <label className={styles.field}>
            College
            <input
              className={styles.input}
              name="college"
              value={college}
              onChange={(e) => onCollege(e.target.value)}
              list={listId}
              maxLength={80}
              placeholder="e.g. Anna University"
              autoComplete="off"
            />
            <datalist id={listId}>
              {options.map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
            <span className={styles.hint}>Pick a suggestion if yours is listed, so your college shows as one.</span>
          </label>
          <label className={styles.field}>
            Who sees your activity
            <select
              className={styles.select}
              name="visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as MyProfile["visibility"])}
            >
              <option value="private">Only me</option>
              <option value="friends">Friends</option>
              <option value="public">Everyone</option>
            </select>
            <span className={styles.hint}>{VISIBILITY_HINT[visibility]}</span>
          </label>
        </div>
        <div className={styles.actions}>
          <button className={styles.btn} type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save profile"}
          </button>
          {profile.username && (
            <Link className={styles.ghost} href={`/u/${profile.username}`}>
              <ExternalLink size={15} />
              View profile
            </Link>
          )}
          {state.message && (
            <span className={state.ok ? styles.ok : styles.err} role="status">
              {state.message}
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
