/**
 * Media limits and link classification. Client-safe: the paste box uses it
 * to answer before anything is sent, the route uses it again.
 */

/** Beta cap: one video, upload or recording may be at most an hour long. */
export const MAX_SOURCE_SECONDS = 60 * 60;

/** Media is transcribed in windows of this length (about 2.4 MB of 32 kbps mp3). */
export const PART_SECONDS = 10 * 60;

/** Whisper parts one user may queue per day (18 x 10 min = 3 hours). */
export const DAILY_TRANSCRIBE_PARTS = 18;

export const SOURCE_TOO_LONG_MESSAGE =
  "LoreBook takes up to 1 hour per video or recording during the beta. Trim it or split it into parts, then add each part.";

export const INSTAGRAM_MESSAGE =
  "Instagram reels can't be read from a link. Save the reel to your phone, then upload the video file here.";

export type MediaLink =
  | { kind: "youtube"; videoId: string; url: string }
  | { kind: "instagram" }
  | { kind: "drive"; fileId: string; url: string }
  | { kind: "vimeo"; videoId: string; url: string }
  | { kind: "direct"; url: string }
  | { kind: "invalid"; reason: string };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

export function classifyMediaLink(raw: string): MediaLink {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { kind: "invalid", reason: "That doesn't look like a link. Paste the full address starting with https://" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { kind: "invalid", reason: "Only http(s) links work." };
  }
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.)/, "");

  if (host === "youtu.be") {
    const id = url.pathname.slice(1).split("/")[0];
    if (YT_ID.test(id)) return { kind: "youtube", videoId: id, url: `https://www.youtube.com/watch?v=${id}` };
  }
  if (host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
    const v = url.searchParams.get("v");
    const pathId = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/)?.[1];
    const id = v ?? pathId;
    if (id && YT_ID.test(id)) return { kind: "youtube", videoId: id, url: `https://www.youtube.com/watch?v=${id}` };
    return { kind: "invalid", reason: "Paste the link of one YouTube video (playlists and channels aren't supported)." };
  }
  if (host === "instagram.com" || host.endsWith(".instagram.com") || host === "instagr.am") {
    return { kind: "instagram" };
  }
  if (host === "drive.google.com" || host === "docs.google.com") {
    const id = url.pathname.match(/\/d\/([A-Za-z0-9_-]{10,})/)?.[1] ?? url.searchParams.get("id");
    if (id) return { kind: "drive", fileId: id, url: `https://drive.google.com/file/d/${id}/view` };
    return { kind: "invalid", reason: "Paste the share link of one Google Drive file." };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = url.pathname.match(/\/(?:video\/)?(\d{5,})/)?.[1];
    if (id) return { kind: "vimeo", videoId: id, url: `https://vimeo.com/${id}` };
  }
  if (isPrivateHost(host)) return { kind: "invalid", reason: "That link points to a private network." };
  return { kind: "direct", url: url.toString() };
}

/** Blocks obvious internal addresses (SSRF). The server re-checks the resolved IP. */
export function isPrivateHost(host: string): boolean {
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) return true;
  return isPrivateIp(host.replace(/^\[|\]$/g, ""));
}

export function isPrivateIp(ip: string): boolean {
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (!v6.includes(":")) return false;
  if (v6.startsWith("::ffff:")) return isPrivateIp(v6.slice(7));
  return v6 === "::1" || v6 === "::" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
