import { spawn } from "node:child_process";
import { lookup } from "node:dns/promises";
import { isPrivateIp, type MediaLink } from "./links";

/**
 * Direct media links (an .mp4 URL, a public Google Drive share, a Vimeo
 * video): ffmpeg reads them over HTTP and pulls out only the audio of one
 * window at a time, so nothing large is downloaded or held in memory.
 */

export class LinkNotMediaError extends Error {
  override name = "LinkNotMediaError";
}

const SIGN_IN_MESSAGE =
  "This link opens a web page, not a video file. If it needs a sign-in or isn't shared publicly, download the video and upload the file instead.";

function ffmpegPath(): string {
  // ffmpeg-static exports the binary's absolute path.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const p = require("ffmpeg-static") as string | null;
  if (!p) throw new Error("ffmpeg binary is missing from this deployment");
  return p;
}

/** Turns a classified link into a URL ffmpeg can read, or explains why it can't. */
export async function resolveMediaUrl(link: MediaLink): Promise<string> {
  switch (link.kind) {
    case "drive":
      return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(link.fileId)}&export=download&confirm=t`;
    case "vimeo":
      return resolveVimeo(link.videoId);
    case "direct":
      return link.url;
    default:
      throw new LinkNotMediaError("This link isn't a video or audio file.");
  }
}

async function resolveVimeo(id: string): Promise<string> {
  const res = await fetch(`https://player.vimeo.com/video/${id}/config`, {
    headers: { Referer: `https://vimeo.com/${id}`, "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new LinkNotMediaError(
      "Vimeo didn't share this video (it may be private or embed-restricted). Download it and upload the file instead.",
    );
  }
  const config = (await res.json()) as {
    request?: {
      files?: {
        progressive?: Array<{ url: string; height?: number }>;
        hls?: { default_cdn?: string; cdns?: Record<string, { url: string }> };
      };
    };
  };
  const files = config.request?.files;
  const progressive = [...(files?.progressive ?? [])].sort((a, b) => (a.height ?? 0) - (b.height ?? 0))[0];
  if (progressive?.url) return progressive.url;
  const cdn = files?.hls?.cdns?.[files.hls.default_cdn ?? ""] ?? Object.values(files?.hls?.cdns ?? {})[0];
  if (cdn?.url) return cdn.url;
  throw new LinkNotMediaError("Vimeo didn't offer a playable file for this video. Download it and upload the file instead.");
}

/** Refuses links that point inside a private network, after DNS. */
async function assertPublicHost(url: string): Promise<void> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(host, { all: true }).catch(() => []);
  if (!addresses.length) throw new LinkNotMediaError("That link's website couldn't be found.");
  if (addresses.some((a) => isPrivateIp(a.address))) {
    throw new LinkNotMediaError("That link points to a private network.");
  }
}

/**
 * Checks the link serves media (not a sign-in page) and reads its length.
 * Returns the duration in seconds.
 */
export async function probeMedia(mediaUrl: string): Promise<number> {
  await assertPublicHost(mediaUrl);
  const isHls = /\.m3u8(\?|$)/.test(mediaUrl);
  if (!isHls) {
    const res = await fetch(mediaUrl, {
      headers: { Range: "bytes=0-2047" },
      redirect: "follow",
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    }).catch(() => null);
    if (!res) throw new LinkNotMediaError("Couldn't open that link. Check it opens in a private browser window.");
    await res.body?.cancel().catch(() => {});
    if (res.status === 401 || res.status === 403) throw new LinkNotMediaError(SIGN_IN_MESSAGE);
    if (!res.ok) throw new LinkNotMediaError(`That link answered with an error (${res.status}).`);
    await assertPublicHost(res.url);
    const type = res.headers.get("content-type") ?? "";
    if (/text\/html|application\/json|text\/plain/i.test(type)) throw new LinkNotMediaError(SIGN_IN_MESSAGE);
  }

  const { stderr } = await runFfmpeg(["-hide_banner", "-i", mediaUrl], 30_000, true);
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) {
    if (/Invalid data found|could not find codec|does not contain any stream/i.test(stderr)) {
      throw new LinkNotMediaError("That link isn't a video or audio file ffmpeg can read.");
    }
    throw new Error(`Couldn't read the media length: ${stderr.slice(-300)}`);
  }
  if (!/Audio:/.test(stderr)) throw new LinkNotMediaError("That video has no sound track to transcribe.");
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** Audio of [offset, offset + seconds) as 16 kHz mono 32 kbps mp3. */
export async function extractAudioWindow(mediaUrl: string, offset: number, seconds: number): Promise<Buffer> {
  const { stdout } = await runFfmpeg(
    [
      "-hide_banner", "-loglevel", "error",
      "-ss", String(offset),
      "-i", mediaUrl,
      "-t", String(seconds),
      "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k",
      "-f", "mp3", "pipe:1",
    ],
    50_000,
  );
  return stdout;
}

function runFfmpeg(
  args: string[],
  timeoutMs: number,
  allowFailure = false,
): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("ffmpeg timed out reading the link"));
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => {
      if (err.length < 20_000) err += d.toString();
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !allowFailure) reject(new Error(`ffmpeg failed (${code}): ${err.slice(-300)}`));
      else resolve({ stdout: Buffer.concat(out), stderr: err });
    });
  });
}
