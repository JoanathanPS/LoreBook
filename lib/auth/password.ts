/** Rough password strength, 0-4. Used by the reset form's meter and by the server check. */
export function passwordScore(pw: string): number {
  if (pw.length < 8) return 0;
  let score = 1;
  if (pw.length >= 12) score++;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes >= 2) score++;
  if (classes >= 3) score++;
  if (/^(.)\1+$/.test(pw) || /^(password|12345678|qwerty)/i.test(pw)) return 0;
  return Math.min(4, score);
}

export const PASSWORD_LABELS = ["Too short", "Weak", "OK", "Good", "Strong"] as const;
