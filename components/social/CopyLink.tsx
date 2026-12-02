"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { track } from "@/lib/analytics/track";
import styles from "./social.module.css";

/** A link with Copy and (where the phone supports it) Share buttons. */
export function CopyLink({ url, shareText, event }: { url: string; shareText: string; event: string }) {
  const [copied, setCopied] = useState(false);
  // Decided after mount so server and client render the same first.
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(typeof navigator.share === "function"), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      track(event, { via: "copy" });
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked: the link is still visible to select by hand.
    }
  }

  async function share() {
    try {
      await navigator.share({ title: "LoreBook", text: shareText, url });
      track(event, { via: "share" });
    } catch {
      // Cancelled.
    }
  }

  return (
    <div className={styles.linkBox}>
      <span className={styles.linkText} title={url}>
        {url.replace(/^https?:\/\//, "")}
      </span>
      <button type="button" className={styles.ghost} onClick={copy}>
        {copied ? <Check size={15} /> : <Copy size={15} />}
        {copied ? "Copied" : "Copy"}
      </button>
      {canShare && (
        <button type="button" className={styles.ghost} onClick={share}>
          <Share2 size={15} />
          Share
        </button>
      )}
    </div>
  );
}
