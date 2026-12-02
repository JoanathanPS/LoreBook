/** The public address of the site, for sitemap, robots and share previews. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://lorebook.joanathan.in").replace(/\/$/, "");

export const SITE_NAME = "LoreBook";
export const SITE_DESCRIPTION =
  "Turn PDFs, lecture recordings, and handwritten notes into a chat-able, quizzable, mastery-tracked study workspace.";

/** Signed-in pages and APIs: never worth indexing (they redirect to login anyway). */
export const PRIVATE_PATHS = [
  "/api/",
  "/dashboard",
  "/library",
  "/document",
  "/chat",
  "/study",
  "/reels",
  "/map",
  "/course",
  "/forecast",
  "/live",
  "/lore",
  "/join",
  "/settings",
  "/plan",
  "/grade",
  "/welcome",
  "/r/",
  "/f/",
  "/u/",
];
