"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { BrandMark } from "@/components/brand/Logo";
import { canonicalCollege, collegeFromEmail } from "@/lib/colleges";
import { track } from "@/lib/analytics/track";
import styles from "./WelcomeForm.module.css";

const ROLES = [
  { value: "student", label: "Student" },
  { value: "teacher", label: "Teacher" },
] as const;

const YEARS = ["1st year", "2nd year", "3rd year", "4th year", "Postgrad", "Other"];

const SOURCES = ["A friend or classmate", "My teacher", "Instagram", "LinkedIn", "YouTube", "Search", "Other"];

/**
 * Saved to the account's metadata (Supabase Auth → Users shows it), so no
 * extra table is needed. `onboarded` stops this page appearing again.
 */
export function WelcomeForm({ defaultName, email, next }: { defaultName: string; email: string | null; next: string }) {
  const [name, setName] = useState(defaultName);
  const [role, setRole] = useState<"student" | "teacher">("student");
  const [institution, setInstitution] = useState(collegeFromEmail(email) ?? "");
  const [subject, setSubject] = useState("");
  const [year, setYear] = useState("");
  const [source, setSource] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Tell us what to call you.");
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { error: err } = await supabase.auth.updateUser({
      data: {
        full_name: name.trim().slice(0, 60),
        role,
        institution: institution.trim().slice(0, 120) || null,
        subject: subject.trim().slice(0, 120) || null,
        year: role === "student" ? year || null : null,
        heard_from: source || null,
        onboarded: true,
        onboarded_at: new Date().toISOString(),
      },
    });
    if (err) {
      setSaving(false);
      return setError("Couldn't save that. Try again.");
    }
    // Seed the social profile (college, display name); username is picked in Account.
    try {
      const { data: me } = await supabase.auth.getUser();
      await supabase.rpc("ensure_profile");
      if (me.user) {
        const inst = canonicalCollege(institution).slice(0, 80);
        await supabase
          .from("profiles")
          .update({ display_name: name.trim().slice(0, 40), college: inst.length >= 2 ? inst : null })
          .eq("user_id", me.user.id);
      }
    } catch {
      // Optional; Account can fill it in later.
    }
    track("onboarded", { role, year: year || null, heard_from: source || null });
    // The server reads the profile from the session token, so get a fresh one.
    await supabase.auth.refreshSession();
    window.location.assign(next);
  }

  return (
    <main className={styles.page}>
      <form className={styles.card} onSubmit={submit}>
        <BrandMark size={34} />
        <h1 className={styles.title}>Welcome aboard</h1>
        <p className={styles.sub}>
          A few details so LoreBook fits how you study, and so classmates know who&rsquo;s sharing notes.
          {email && <span className={styles.email}>Signed in as {email}.</span>}
        </p>

        <label className={styles.field}>
          <span>What should we call you?</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            autoFocus
            required
            maxLength={60}
          />
        </label>

        <fieldset className={styles.field}>
          <legend>I&rsquo;m a</legend>
          <div className={styles.segment}>
            {ROLES.map((r) => (
              <button
                key={r.value}
                type="button"
                aria-pressed={role === r.value}
                data-on={role === r.value}
                onClick={() => setRole(r.value)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </fieldset>

        <label className={styles.field}>
          <span>College or university</span>
          <input
            value={institution}
            onChange={(e) => setInstitution(e.target.value)}
            placeholder="e.g. IIT Madras"
            maxLength={120}
          />
        </label>

        <div className={styles.row}>
          <label className={styles.field}>
            <span>{role === "teacher" ? "What you teach" : "What you study"}</span>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={role === "teacher" ? "e.g. Thermodynamics" : "e.g. Mechanical Engineering"}
              maxLength={120}
            />
          </label>
          {role === "student" && (
            <label className={styles.field}>
              <span>Year</span>
              <select value={year} onChange={(e) => setYear(e.target.value)}>
                <option value="">Choose</option>
                {YEARS.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
            </label>
          )}
        </div>

        <label className={styles.field}>
          <span>How did you hear about LoreBook?</span>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">Choose (optional)</option>
            {SOURCES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}

        <button type="submit" className={styles.submit} disabled={saving}>
          {saving ? "Saving" : "Start studying"}
        </button>
      </form>
    </main>
  );
}
