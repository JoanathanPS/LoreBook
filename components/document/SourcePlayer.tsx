"use client";

import { useEffect, useRef, useState } from "react";
import type { PlayerSource } from "@/lib/media/player-source";
import { formatClock } from "@/lib/media/links";
import { MediaPlayer } from "./MediaPlayer";
import styles from "./MediaPlayer.module.css";

/**
 * Opens any video/audio source at the cited second: a YouTube or Vimeo
 * embed, a direct file, or a recording stored as 10-minute parts (played
 * back to back, as one timeline).
 */
export function SourcePlayer({ source, startAt, title }: { source: PlayerSource; startAt?: number; title?: string }) {
  const t = Math.max(0, Math.floor(startAt ?? 0));

  if (source.kind === "youtube") {
    return (
      <div className={styles.embed}>
        <iframe
          key={t}
          src={`https://www.youtube-nocookie.com/embed/${source.videoId}?start=${t}&rel=0${startAt !== undefined ? "&autoplay=1" : ""}`}
          title={title ?? "YouTube video"}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          data-testid="youtube-embed"
        />
      </div>
    );
  }
  if (source.kind === "vimeo") {
    return (
      <div className={styles.embed}>
        <iframe
          key={t}
          src={`https://player.vimeo.com/video/${source.videoId}#t=${t}s`}
          title={title ?? "Vimeo video"}
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
        />
      </div>
    );
  }
  if (source.kind === "drive") {
    return (
      <>
        <div className={styles.embed}>
          <iframe src={`https://drive.google.com/file/d/${source.fileId}/preview`} title={title ?? "Google Drive video"} allow="autoplay" />
        </div>
        {startAt !== undefined && <p className={styles.note}>Drive can&apos;t jump to a time: skip to {formatClock(t)}.</p>}
      </>
    );
  }
  if (source.kind === "file") return <MediaPlayer src={source.src} kind={source.media} startAt={startAt} />;
  return <PartsPlayer parts={source.parts} startAt={startAt} />;
}

function PartsPlayer({ parts, startAt }: { parts: Array<{ src: string; offset: number }>; startAt?: number }) {
  const ref = useRef<HTMLAudioElement>(null);
  const indexFor = (sec: number) => {
    let i = 0;
    parts.forEach((p, idx) => {
      if (p.offset <= sec) i = idx;
    });
    return i;
  };
  const [index, setIndex] = useState(() => indexFor(startAt ?? 0));
  const pendingSeek = useRef<number | null>(startAt !== undefined ? startAt - parts[indexFor(startAt)].offset : null);
  const autoplay = useRef(false);

  useEffect(() => {
    if (startAt === undefined) return;
    const i = indexFor(startAt);
    pendingSeek.current = startAt - parts[i].offset;
    setIndex(i);
    const el = ref.current;
    if (el && i === index && el.readyState >= 1) {
      el.currentTime = pendingSeek.current;
      pendingSeek.current = null;
    }
    // indexFor depends only on parts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startAt, parts]);

  return (
    <div>
      <audio
        ref={ref}
        key={parts[index].src}
        src={parts[index].src}
        controls
        autoPlay={autoplay.current}
        className={styles.audioPlayer}
        onLoadedMetadata={(e) => {
          if (pendingSeek.current !== null) {
            e.currentTarget.currentTime = pendingSeek.current;
            pendingSeek.current = null;
          }
        }}
        onEnded={() => {
          if (index < parts.length - 1) {
            autoplay.current = true;
            setIndex(index + 1);
          }
        }}
      />
      {parts.length > 1 && (
        <div className={styles.parts} role="group" aria-label="Recording parts">
          {parts.map((p, i) => (
            <button
              key={p.src}
              type="button"
              data-active={i === index}
              onClick={() => {
                autoplay.current = true;
                setIndex(i);
              }}
            >
              {formatClock(p.offset)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
