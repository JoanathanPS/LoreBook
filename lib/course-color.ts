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

/** `var(--line-<color>)` for the course, for inline `style` use. */
export function courseLineVar(courseId: string): string {
  return `var(--line-${courseLine(courseId)})`;
}
