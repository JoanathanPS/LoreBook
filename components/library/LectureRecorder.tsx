"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Mic, Pause, Play, Square, Trash2, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { MAX_SOURCE_SECONDS, PART_SECONDS, formatClock } from "@/lib/media/links";
import { partPath, uploadMediaParts } from "@/lib/media/upload-parts";
import {
  appendChunk,
  deleteSession,
  listSessions,
  partBlob,
  saveSession,
  type RecordingSession,
} from "@/lib/media/recorder-store";
import { useLiveSeed } from "./DocumentLiveProvider";
import styles from "./MediaSources.module.css";

type Phase = "idle" | "recording" | "paused" | "saving" | "error";

/** Minimal Web Speech API surface (Chrome/Edge expose it as webkitSpeechRecognition). */
interface SpeechRec {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}

function speechCtor(): (new () => SpeechRec) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function pickMime(): string {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) return m;
  }
  return "";
}

function defaultTitle(): string {
  const d = new Date();
  return `Lecture recording, ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ${d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
}

/**
 * Records a lecture in the browser. Audio is cut into 10-minute parts; each
 * finished part uploads straight away, and every 5 seconds of audio is kept
 * in IndexedDB until the recording is saved, so closing or losing the tab
 * doesn't lose the lecture. Optional live captions use the browser's own
 * speech recognition; Whisper makes the transcript that gets cited.
 */
export function LectureRecorder({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const router = useRouter();
  const seed = useLiveSeed();
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [title, setTitle] = useState(defaultTitle);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [captionsOn, setCaptionsOn] = useState(true);
  const [captions, setCaptions] = useState<string[]>([]);
  const [interim, setInterim] = useState("");
  const [recovered, setRecovered] = useState<RecordingSession | null>(null);
  const [level, setLevel] = useState(0);

  const session = useRef<RecordingSession | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const partStartedAt = useRef(0);
  const partElapsedBefore = useRef(0);
  const ticker = useRef<number | null>(null);
  const speech = useRef<SpeechRec | null>(null);
  const wakeLock = useRef<{ release(): Promise<void> } | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const phaseRef = useRef<Phase>("idle");
  const rotating = useRef(false);
  const userId = useRef<string | null>(null);
  const supportsSpeech = speechCtor() !== null;

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    listSessions()
      .then((all) => setRecovered(all.find((s) => s.courseId === courseId) ?? null))
      .catch(() => {});
  }, [courseId]);

  // Warn before closing the tab mid-recording (the audio is kept anyway).
  useEffect(() => {
    if (phase !== "recording" && phase !== "paused") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);

  const keepAwake = useCallback(async () => {
    try {
      const nav = navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } };
      wakeLock.current = (await nav.wakeLock?.request("screen")) ?? null;
    } catch {
      // Not supported or denied: recording still works with the screen off on most devices.
    }
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && (phaseRef.current === "recording" || phaseRef.current === "paused")) {
        void keepAwake();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [keepAwake]);

  function currentPart() {
    const s = session.current!;
    return s.parts[s.parts.length - 1];
  }

  function partSeconds(): number {
    const running = phaseRef.current === "recording" ? (Date.now() - partStartedAt.current) / 1000 : 0;
    return partElapsedBefore.current + running;
  }

  const uploadPart = useCallback(async (index: number) => {
    const s = session.current;
    if (!s || !userId.current) return;
    const blob = await partBlob(s.id, index, s.mime);
    if (blob.size < 1024) return;
    const { error: upErr } = await createClient()
      .storage.from("documents")
      .upload(partPath(userId.current, s.id, index, s.mime), blob, { contentType: s.mime, upsert: true });
    if (!upErr) {
      const part = s.parts.find((p) => p.index === index);
      if (part) part.uploaded = true;
      await saveSession(s);
    }
  }, []);

  function startRecorder(partIndex: number) {
    const s = session.current!;
    const rec = new MediaRecorder(stream.current!, { mimeType: s.mime || undefined, audioBitsPerSecond: 32_000 });
    rec.ondataavailable = (e) => {
      if (!e.data.size || !session.current) return;
      const part = session.current.parts.find((p) => p.index === partIndex);
      if (part) part.duration = Math.round(partSeconds() * 10) / 10;
      void appendChunk(s.id, partIndex, e.data).then(() => saveSession(session.current!));
    };
    rec.start(5_000);
    recorder.current = rec;
    partStartedAt.current = Date.now();
    partElapsedBefore.current = 0;
  }

  /** Closes the current part (a finished 10-minute file) and opens the next one. */
  async function rotatePart() {
    if (rotating.current || !recorder.current) return;
    rotating.current = true;
    const s = session.current!;
    const finished = currentPart();
    finished.duration = Math.round(partSeconds() * 10) / 10;
    await stopRecorder();
    s.parts.push({ index: finished.index + 1, offset: finished.offset + finished.duration, duration: 0, uploaded: false });
    await saveSession(s);
    startRecorder(finished.index + 1);
    rotating.current = false;
    void uploadPart(finished.index);
  }

  function stopRecorder(): Promise<void> {
    const rec = recorder.current;
    if (!rec || rec.state === "inactive") return Promise.resolve();
    return new Promise((resolve) => {
      rec.addEventListener("stop", () => setTimeout(resolve, 50), { once: true });
      rec.stop();
    });
  }

  function startSpeech() {
    const Ctor = speechCtor();
    if (!Ctor || !captionsOn) return;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-IN";
    rec.onresult = (e) => {
      let live = "";
      const finals: string[] = [];
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finals.push(r[0].transcript.trim());
        else live += r[0].transcript;
      }
      if (finals.length) setCaptions((prev) => [...prev, ...finals].slice(-6));
      setInterim(live);
    };
    // Chrome ends recognition every minute or so; restart while recording.
    rec.onend = () => {
      if (phaseRef.current === "recording" && speech.current === rec) {
        try {
          rec.start();
        } catch {
          /* already started */
        }
      }
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") speech.current = null;
    };
    try {
      rec.start();
      speech.current = rec;
    } catch {
      speech.current = null;
    }
  }

  function stopSpeech() {
    const rec = speech.current;
    speech.current = null;
    rec?.stop();
    setInterim("");
  }

  function startLevelMeter(media: MediaStream) {
    try {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(media).connect(analyser);
      audioCtx.current = ctx;
      const data = new Uint8Array(analyser.fftSize);
      const read = () => {
        if (!audioCtx.current) return;
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
        setLevel(Math.min(1, peak / 64));
        requestAnimationFrame(read);
      };
      read();
    } catch {
      /* meter is cosmetic */
    }
  }

  async function start() {
    setError(null);
    const mime = pickMime();
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("This browser can't record audio. Try Chrome, Edge or Safari.");
      return;
    }
    try {
      const { data } = await createClient().auth.getUser();
      if (!data.user) throw new Error("Not signed in. Please log in again.");
      userId.current = data.user.id;
      stream.current = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      setError(
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Microphone access was blocked. Allow the microphone for this site and try again."
          : err instanceof Error
            ? err.message
            : "Couldn't open the microphone.",
      );
      return;
    }
    session.current = {
      id: crypto.randomUUID(),
      courseId,
      title,
      mime,
      createdAt: Date.now(),
      parts: [{ index: 0, offset: 0, duration: 0, uploaded: false }],
    };
    await saveSession(session.current);
    startRecorder(0);
    setPhase("recording");
    phaseRef.current = "recording";
    setElapsed(0);
    setCaptions([]);
    startSpeech();
    startLevelMeter(stream.current);
    void keepAwake();
    ticker.current = window.setInterval(() => {
      const s = session.current;
      if (!s || phaseRef.current !== "recording") return;
      const part = currentPart();
      const total = part.offset + partSeconds();
      setElapsed(total);
      if (total >= MAX_SOURCE_SECONDS) void finish();
      else if (partSeconds() >= PART_SECONDS) void rotatePart();
    }, 500);
  }

  function pause() {
    if (recorder.current?.state !== "recording") return;
    recorder.current.pause();
    partElapsedBefore.current += (Date.now() - partStartedAt.current) / 1000;
    setPhase("paused");
    phaseRef.current = "paused";
    stopSpeech();
  }

  function resume() {
    if (recorder.current?.state !== "paused") return;
    recorder.current.resume();
    partStartedAt.current = Date.now();
    setPhase("recording");
    phaseRef.current = "recording";
    startSpeech();
  }

  function releaseDevices() {
    if (ticker.current) window.clearInterval(ticker.current);
    ticker.current = null;
    stopSpeech();
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    void audioCtx.current?.close();
    audioCtx.current = null;
    void wakeLock.current?.release().catch(() => {});
    wakeLock.current = null;
  }

  async function finish() {
    if (phaseRef.current !== "recording" && phaseRef.current !== "paused") return;
    const wasPausedAt = phaseRef.current === "paused";
    setPhase("saving");
    phaseRef.current = "saving";
    const s = session.current!;
    const last = currentPart();
    last.duration = Math.round((wasPausedAt ? partElapsedBefore.current : partSeconds()) * 10) / 10;
    await stopRecorder();
    releaseDevices();
    await saveSession(s);
    await submit(s);
  }

  async function submit(s: RecordingSession) {
    setPhase("saving");
    setStatus("Uploading the recording");
    try {
      const parts = s.parts.filter((p) => p.duration >= 1);
      if (!parts.length) throw new Error("Nothing was recorded.");
      const blobs = await Promise.all(parts.map((p) => partBlob(s.id, p.index, s.mime)));
      const uploaded = new Set(parts.map((p, i) => (p.uploaded ? i : -1)).filter((i) => i >= 0));
      // Uploaded parts keep their path (part-NNN); renumber only if some were empty.
      const contiguous = parts.every((p, i) => p.index === i);
      const durationS = parts.reduce((sum, p) => sum + p.duration, 0);
      const documentId = await uploadMediaParts({
        courseId,
        title: title.trim() || s.title,
        kind: "recording",
        type: "audio",
        parts: blobs,
        offsets: parts.map((p) => p.offset),
        durationS,
        documentId: s.id,
        uploaded: contiguous ? uploaded : undefined,
      });
      await deleteSession(s.id);
      seed?.({
        id: documentId,
        status: "processing",
        stage: "queued",
        progress: 0,
        error_message: null,
        processing_started_at: new Date().toISOString(),
      });
      router.refresh();
      onClose();
    } catch (err) {
      setPhase("error");
      setError(
        `${err instanceof Error ? err.message : "Saving failed"}. The recording is kept on this device; try Save again.`,
      );
      setRecovered(s);
    } finally {
      setStatus(null);
    }
  }

  useEffect(() => () => releaseDevices(), []);

  const recording = phase === "recording" || phase === "paused";
  const left = Math.max(0, MAX_SOURCE_SECONDS - elapsed);

  return (
    <div className={styles.recorder} aria-label="Lecture recorder">
      {recovered && !recording && phase !== "saving" && (
        <div className={styles.recovered} role="status">
          <span>
            Unsaved recording from {new Date(recovered.createdAt).toLocaleString("en-IN")} (
            {formatClock(recovered.parts.reduce((t, p) => t + p.duration, 0))})
          </span>
          <button type="button" className={styles.primaryBtn} onClick={() => void submit(recovered)}>
            Save it
          </button>
          <button
            type="button"
            className={styles.ghostBtn}
            onClick={() => {
              void deleteSession(recovered.id);
              setRecovered(null);
              setError(null);
              setPhase("idle");
            }}
          >
            <Trash2 size={14} /> Discard
          </button>
        </div>
      )}

      <label className={styles.titleField}>
        <span>Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} disabled={phase === "saving"} />
      </label>

      <div className={styles.recRow}>
        <span className={styles.clock} data-live={phase === "recording"} aria-live="off">
          <span className={styles.dot} style={{ transform: `scale(${1 + level * 0.8})` }} aria-hidden />
          {formatClock(elapsed)}
        </span>
        {phase === "idle" || phase === "error" ? (
          <button type="button" className={styles.primaryBtn} onClick={() => void start()}>
            <Mic size={15} /> Start recording
          </button>
        ) : phase === "saving" ? (
          <span className={styles.saving}>
            <Loader2 size={14} className={styles.spin} /> {status ?? "Saving"}
          </span>
        ) : (
          <>
            {phase === "recording" ? (
              <button type="button" className={styles.ghostBtn} onClick={pause}>
                <Pause size={15} /> Pause
              </button>
            ) : (
              <button type="button" className={styles.ghostBtn} onClick={resume}>
                <Play size={15} /> Resume
              </button>
            )}
            <button type="button" className={styles.primaryBtn} onClick={() => void finish()}>
              <Square size={14} /> Stop and save
            </button>
          </>
        )}
        {!recording && phase !== "saving" && (
          <button type="button" className={styles.ghostBtn} onClick={onClose}>
            Close
          </button>
        )}
      </div>

      {supportsSpeech && (
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={captionsOn}
            disabled={recording}
            onChange={(e) => setCaptionsOn(e.target.checked)}
          />
          Live captions (rough; the saved transcript is more accurate)
        </label>
      )}

      {recording && captionsOn && supportsSpeech && (
        <div className={styles.captions} aria-live="polite">
          {captions.length === 0 && !interim ? (
            <span className={styles.muted}>Listening…</span>
          ) : (
            <>
              {captions.map((c, i) => (
                <p key={i}>{c}</p>
              ))}
              {interim && <p className={styles.muted}>{interim}</p>}
            </>
          )}
        </div>
      )}

      <p className={styles.muted}>
        {recording
          ? `Keep this tab open. Audio is saved on this device as you go. ${formatClock(left)} left (1 hour limit).`
          : "Up to 1 hour. Keep the phone or laptop near the speaker; you can pause between topics."}
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
