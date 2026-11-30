/**
 * What the chat says while it waits for the first word of an answer.
 * Rotates every ~1.6s; the first line is always the plain one.
 */
export function loadingLines(courseName: string): string[] {
  return [
    `Reading ${courseName}`,
    "Combobulating",
    "Minding the gap",
    "Locking in",
    "Vibe-checking your sources",
    "No cap, reading your notes",
    "Flipping to the right page",
    "Cooking up an answer",
    "Asking the syllabus nicely",
    "Connecting the dots (and the stations)",
    "Highlighting the important bits",
    "Doing the reading so you don't have to",
  ];
}
