/**
 * Every course owns one line color, picked from its id so it is stable
 * across sessions and devices without a database column. The value is a
 * CSS variable, so it follows the light/dark theme.
 */
export const LINE_COLORS = ["red", "teal", "blue", "amber", "green", "violet"] as const;
export type LineColor = (typeof LINE_COLORS)[number];

export function courseLine(courseId: string): LineColor {
  let h = 0;
  for (let i = 0; i < courseId.length; i++) h = (h * 31 + courseId.charCodeAt(i)) | 0;
  return LINE_COLORS[Math.abs(h) % LINE_COLORS.length];
}

/**
 * The course's color as a CSS value. The app shell assigns each of your
 * courses its own color in creation order (`--c-<id>`, see courseColorCss),
 * so two courses never share one; the hash is only the fallback outside it.
 */
export function courseLineVar(courseId: string): string {
  return `var(--c-${courseId}, var(--line-${courseLine(courseId)}))`;
}

/** `:root` rules giving each course a distinct line color, in the given order. */
export function courseColorCss(courseIds: string[]): string {
  const safe = courseIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (!safe.length) return "";
  return `:root{${safe.map((id, i) => `--c-${id}:var(--line-${LINE_COLORS[i % LINE_COLORS.length]})`).join(";")}}`;
}
