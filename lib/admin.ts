/**
 * Admin = an email listed in ADMIN_EMAILS (comma-separated, server env only).
 * Used for reviewing syllabus templates. Unset means nobody is admin.
 */
export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const list = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.toLowerCase());
}
