"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { UserPlus } from "lucide-react";
import { sendFriendRequest } from "@/lib/actions/social";
import { track } from "@/lib/analytics/track";
import styles from "./social.module.css";

export function AddFriendButton({ username }: { username: string }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  function add() {
    start(async () => {
      const res = await sendFriendRequest(username);
      setResult({ ok: res.ok, text: res.message ?? "" });
      if (res.ok) track("friend_request_sent", { via: "link" });
    });
  }

  if (result?.ok) {
    return (
      <>
        <p className={styles.ok} role="status">
          {result.text}
        </p>
        <Link className={styles.ghost} href="/settings#friends">
          See your friends
        </Link>
      </>
    );
  }

  return (
    <>
      <button type="button" className={styles.btn} onClick={add} disabled={pending}>
        <UserPlus size={16} />
        {pending ? "Sending…" : "Add friend"}
      </button>
      {result && !result.ok && (
        <p className={styles.err} role="status">
          {result.text || "Couldn't send. Try again."}
        </p>
      )}
    </>
  );
}
