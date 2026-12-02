"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { track } from "@/lib/analytics/track";
import styles from "./social.module.css";

/**
 * Fetches a story image and hands it to the phone's share sheet, or
 * downloads it where file sharing isn't supported (most desktops).
 */
export function ShareImageButton({
  src,
  filename,
  card,
  label = "Get story image",
  className,
}: {
  src: string;
  filename: string;
  card: string;
  label?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(src, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const file = new File([blob], filename, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: "LoreBook" });
          track("share_card_shared", { card, via: "share" });
        } catch {
          // Cancelled.
        }
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        track("share_card_shared", { card, via: "download" });
      }
    } catch {
      setErr("Couldn't make the image. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className={styles.actions}>
      <button type="button" className={className ?? styles.btn} onClick={run} disabled={busy}>
        <Download size={16} />
        {busy ? "Making image…" : label}
      </button>
      {err && <span className={styles.err}>{err}</span>}
    </span>
  );
}
