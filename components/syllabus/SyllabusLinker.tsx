"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { linkCourseTemplate } from "@/lib/actions/syllabus";
import type { TemplateHit } from "@/lib/syllabus/templates";
import { useTemplateSearch } from "./useTemplateSearch";
import { TemplateOptions } from "./TemplateOptions";
import styles from "./Syllabus.module.css";

/**
 * Owner-only: give a course its syllabus. Search the shared templates by
 * code or title, or upload the university syllabus PDF; the course with
 * that code is read out of it and saved as a draft for review.
 */
export function SyllabusLinker({ courseId, suggestion }: { courseId: string; suggestion: string }) {
  const router = useRouter();
  const listId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(suggestion);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [code, setCode] = useState(suggestion.match(/\b[A-Z]{2,4}\s?\d{3,4}\b/i)?.[0].replace(/\s/g, "").toUpperCase() ?? "");
  const [university, setUniversity] = useState("Anna University");
  const [regulation, setRegulation] = useState("R2021");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linking, startLink] = useTransition();
  const { hits, loading } = useTemplateSearch(query);
  const showList = open && hits.length > 0;

  function pick(hit: TemplateHit) {
    setOpen(false);
    setError(null);
    startLink(async () => {
      const res = await linkCourseTemplate(courseId, hit.id);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  }

  async function upload(file: File) {
    setError(null);
    if (!/\.pdf$/i.test(file.name)) return setError("Upload the syllabus as a PDF.");
    if (!/^[A-Z0-9]{4,12}$/.test(code)) return setError("Type your course code first, e.g. CS3491.");
    setBusy("Uploading…");
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Sign in again.");
      const storagePath = `${user.id}/syllabus/${crypto.randomUUID()}.pdf`;
      const { error: upErr } = await supabase.storage
        .from("documents")
        .upload(storagePath, file, { contentType: "application/pdf" });
      if (upErr) throw new Error(upErr.message);
      setBusy(`Reading ${code} from the syllabus…`);
      const res = await fetch("/api/syllabus/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId, storagePath, code, university, regulation }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Couldn't read that syllabus.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className={`${styles.card} ${styles.linker}`}>
      <p className={styles.note}>
        Pick your university syllabus and this course works before you add any notes: its units become Line map
        stations, and chat can answer from general knowledge (labelled) until your notes are in.
      </p>
      <div className={styles.row}>
        <div className={styles.combo}>
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActive(0);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (!showList) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(hits.length - 1, a + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                pick(hits[active]);
              } else if (e.key === "Escape") setOpen(false);
            }}
            placeholder="Search a code or title, e.g. CS3491"
            aria-label="Search syllabus by course code or title"
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showList ? `${listId}-${active}` : undefined}
            autoComplete="off"
            className={`${styles.field} ${styles.wide}`}
          />
          {showList && <TemplateOptions id={listId} hits={hits} active={active} onPick={pick} onHover={setActive} />}
        </div>
        {(linking || loading) && <Loader2 size={16} className="animate-spin" aria-label="Searching" />}
      </div>
      {!loading && query.trim().length >= 2 && hits.length === 0 && (
        <p className={styles.note}>No syllabus for that yet. Upload yours below and it&rsquo;s added for your course.</p>
      )}

      <div className={styles.row}>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\s/g, "").toUpperCase())}
          placeholder="Code"
          aria-label="Course code"
          className={`${styles.field} ${styles.narrow}`}
        />
        <input
          value={university}
          onChange={(e) => setUniversity(e.target.value)}
          aria-label="University"
          className={styles.field}
        />
        <input
          value={regulation}
          onChange={(e) => setRegulation(e.target.value)}
          aria-label="Regulation"
          className={`${styles.field} ${styles.narrow}`}
        />
        <button type="button" className={styles.btn} disabled={!!busy} onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <FileUp size={15} />}
          {busy ?? "Upload syllabus PDF"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
          }}
        />
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
