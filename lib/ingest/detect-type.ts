import type { DocumentType } from "./types";

const EXT_MAP: Record<string, DocumentType> = {
  pdf: "pdf",
  docx: "docx",
  pptx: "pptx",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  mp3: "audio",
  wav: "audio",
  m4a: "audio",
  ogg: "audio",
  flac: "audio",
  mp4: "video",
  mov: "video",
  webm: "video",
  txt: "note",
  md: "note",
};

export function detectDocumentType(filename: string): DocumentType | null {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return EXT_MAP[ext] ?? null;
}

/**
 * Value for an `<input type="file" accept>` covering every supported extension.
 * `.doc` and `.ppt` are left out on purpose until they can be read. `.mov`
 * (and any media over 25 MB) is cut into audio parts in the browser first.
 */
export const ACCEPT_ATTRIBUTE = Object.keys(EXT_MAP)
  .map((ext) => `.${ext}`)
  .join(",");
