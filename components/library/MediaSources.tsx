"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Link2, Mic, Loader2 } from "lucide-react";
import { classifyMediaLink, INSTAGRAM_MESSAGE } from "@/lib/media/links";
import { useLiveSeed } from "./DocumentLiveProvider";
import { LectureRecorder } from "./LectureRecorder";
import styles from "./MediaSources.module.css";

/**
 * Video sources beside the file dropzone: paste a YouTube / video link, or
 * record a lecture. Both end up as a course source whose citations open the
 * video at the cited second.
 */
export function MediaSources({ courseId }: { courseId: string }) {
  const router = useRouter();
  const seed = useLiveSeed();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [recording, setRecording] = useState(false);

  async function addLink(e: React.FormEvent) {
    e.preventDefault();
    const link = classifyMediaLink(url);
    if (link.kind === "instagram") return setMessage({ kind: "error", text: INSTAGRAM_MESSAGE });
    if (link.kind === "invalid") return setMessage({ kind: "error", text: link.reason });
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/documents/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId, url }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; document?: { id: string; title: string } };
      if (!res.ok || !json.document) throw new Error(json.error ?? `Couldn't add that link (${res.status}).`);
      seed?.({
        id: json.document.id,
        status: "processing",
        stage: "queued",
        progress: 0,
        error_message: null,
        processing_started_at: new Date().toISOString(),
      });
      setUrl("");
      setMessage({ kind: "ok", text: `Added “${json.document.title}”. The transcript is on its way.` });
      router.refresh();
    } catch (err) {
      setMessage({ kind: "error", text: err instanceof Error ? err.message : "Couldn't add that link." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <form className={styles.linkForm} onSubmit={addLink}>
        <Link2 size={16} className={styles.linkIcon} aria-hidden />
        <input
          type="url"
          inputMode="url"
          placeholder="Paste a YouTube, Drive, Vimeo or .mp4 link"
          aria-label="Video link"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (message?.kind === "error") setMessage(null);
          }}
          disabled={busy}
        />
        <button type="submit" className={styles.primaryBtn} disabled={busy || !url.trim()}>
          {busy ? <Loader2 size={14} className={styles.spin} /> : null}
          {busy ? "Checking" : "Add video"}
        </button>
        <button
          type="button"
          className={styles.ghostBtn}
          onClick={() => setRecording((r) => !r)}
          aria-expanded={recording}
        >
          <Mic size={15} /> Record lecture
        </button>
      </form>
      {message && (
        <p className={message.kind === "error" ? styles.error : styles.ok} role={message.kind === "error" ? "alert" : "status"}>
          {message.text}
        </p>
      )}
      {recording && <LectureRecorder courseId={courseId} onClose={() => setRecording(false)} />}
    </div>
  );
}
