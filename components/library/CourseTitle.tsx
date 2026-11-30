"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, X } from "lucide-react";
import { renameCourse } from "@/lib/actions/courses";
import styles from "./CourseTitle.module.css";

/** The course hub's title; the owner can rename it in place. */
export function CourseTitle({ courseId, name, canEdit }: { courseId: string; name: string; canEdit: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  function open() {
    setValue(name);
    setError(null);
    setEditing(true);
    requestAnimationFrame(() => input.current?.select());
  }

  function save() {
    if (value.trim() === name) return setEditing(false);
    start(async () => {
      const res = await renameCourse(courseId, value);
      if (res.error) return setError(res.error);
      setEditing(false);
      router.refresh();
    });
  }

  if (!editing) {
    return (
      <div className={styles.row}>
        <h1 className={styles.title}>{name}</h1>
        {canEdit && (
          <button type="button" className={styles.icon} onClick={open} aria-label="Rename course" title="Rename course">
            <Pencil size={16} />
          </button>
        )}
      </div>
    );
  }

  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className={styles.row}>
        <input
          ref={input}
          className={styles.input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
          maxLength={80}
          aria-label="Course name"
          aria-invalid={!!error}
          disabled={pending}
          autoFocus
        />
        <button type="submit" className={styles.icon} data-tone="save" disabled={pending} aria-label="Save name">
          <Check size={18} />
        </button>
        <button type="button" className={styles.icon} onClick={() => setEditing(false)} disabled={pending} aria-label="Cancel">
          <X size={18} />
        </button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
