"use client";

import { MAX_MEDIA_BYTES } from "@/lib/ingest/limits";
import { MAX_SOURCE_SECONDS, PART_SECONDS, SOURCE_TOO_LONG_MESSAGE } from "./links";

/**
 * Cuts a video/audio file into 10-minute, 16 kHz mono mp3 parts in the
 * browser with ffmpeg.wasm. The file is mounted read-only (WORKERFS), so even
 * a 2 GB lecture video is never copied into memory: only the small audio
 * parts are. Whisper then gets parts of about 2.4 MB each.
 */

const CORE_VERSION = "0.12.10";
const CORE_BASE = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`;

/** Files Whisper reads as they are: small, in a container Groq accepts. */
const DIRECT_EXTS = new Set(["mp3", "m4a", "wav", "ogg", "flac", "mp4", "webm"]);

export function needsSplitting(file: File): boolean {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return !DIRECT_EXTS.has(ext) || file.size > MAX_MEDIA_BYTES;
}

export interface SplitResult {
  parts: Blob[];
  offsets: number[];
  durationS: number;
}

export async function splitMediaFile(
  file: File,
  onProgress: (fraction: number) => void,
): Promise<SplitResult> {
  const [{ FFmpeg }, { toBlobURL }] = await Promise.all([import("@ffmpeg/ffmpeg"), import("@ffmpeg/util")]);
  const ffmpeg = new FFmpeg();
  let log = "";
  ffmpeg.on("log", ({ message }) => {
    if (log.length < 50_000) log += `${message}\n`;
  });
  await ffmpeg.load({
    // Served from public/ untouched: bundled, its import(coreURL) breaks.
    classWorkerURL: new URL("/ffmpeg/worker.js", window.location.origin).toString(),
    coreURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
  });

  try {
    await ffmpeg.createDir("/in");
    await ffmpeg.mount("WORKERFS" as never, { files: [file] }, "/in");
    const input = `/in/${file.name}`;

    // Probe: read the length before converting anything.
    await ffmpeg.exec(["-hide_banner", "-i", input]).catch(() => 1);
    const d = log.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const durationS = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0;
    if (!d) throw new Error("This file couldn't be read as video or audio.");
    if (!/Audio:/.test(log)) throw new Error("This video has no sound track to transcribe.");
    if (durationS > MAX_SOURCE_SECONDS + 60) throw new Error(SOURCE_TOO_LONG_MESSAGE);

    ffmpeg.on("progress", ({ time }) => {
      // `time` is in microseconds of output written.
      if (durationS > 0 && time > 0) onProgress(Math.min(0.99, time / 1_000_000 / durationS));
    });
    const code = await ffmpeg.exec([
      "-hide_banner", "-i", input,
      "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k",
      "-f", "segment", "-segment_time", String(PART_SECONDS), "-reset_timestamps", "1",
      "/part%03d.mp3",
    ]);
    if (code !== 0) throw new Error("Couldn't extract the audio from this file.");

    const names = (await ffmpeg.listDir("/"))
      .filter((n) => !n.isDir && /^part\d{3}\.mp3$/.test(n.name))
      .map((n) => n.name)
      .sort();
    const parts: Blob[] = [];
    for (const name of names) {
      const data = (await ffmpeg.readFile(`/${name}`)) as Uint8Array;
      parts.push(new Blob([data.slice()], { type: "audio/mpeg" }));
    }
    if (!parts.length) throw new Error("No audio came out of this file.");
    onProgress(1);
    return { parts, offsets: parts.map((_, i) => i * PART_SECONDS), durationS };
  } finally {
    ffmpeg.terminate();
  }
}
