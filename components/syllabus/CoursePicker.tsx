"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import type { ScannedCourse } from "@/app/api/syllabus/scan/route";
import styles from "./Syllabus.module.css";

const MAX_PICKS = 12;

/** The courses found in a syllabus or course list, to tick. */
export function CoursePicker({
  courses,
  unread = [],
  saving,
  onAdd,
  children,
}: {
  courses: ScannedCourse[];
  unread?: string[];
  saving: boolean;
  onAdd: (templateIds: string[]) => void;
  /** Extra buttons beside "Add". */
  children?: React.ReactNode;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(courses.length === 1 ? [courses[0].templateId] : []));
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();
  const shown = q ? courses.filter((c) => `${c.code} ${c.title}`.toLowerCase().includes(q)) : courses;

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_PICKS) next.add(id);
      return next;
    });
  }

  return (
    <>
      {courses.length > 8 && (
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Find a course"
          aria-label="Find a course"
          className={`${styles.field} ${styles.wide}`}
        />
      )}
      <ul className={styles.picks}>
        {shown.map((c) => (
          <li key={c.templateId}>
            <label className={styles.pick}>
              <input
                type="checkbox"
                checked={picked.has(c.templateId)}
                disabled={!picked.has(c.templateId) && picked.size >= MAX_PICKS}
                onChange={() => toggle(c.templateId)}
              />
              <span className={styles.optionCode}>{c.code}</span>
              <span className={styles.pickTitle}>{c.title}</span>
              {c.units > 0 && (
                <span className={styles.unitHours}>
                  {c.units} {c.units === 1 ? "unit" : "units"}
                </span>
              )}
            </label>
          </li>
        ))}
      </ul>
      {unread.length > 0 && <p className={styles.note}>Couldn&rsquo;t read: {unread.join(", ")}.</p>}
      <div className={styles.row}>
        <button
          type="button"
          className={`${styles.btn} ${styles.solid}`}
          disabled={!picked.size || saving}
          onClick={() => onAdd([...picked])}
        >
          {saving && <Loader2 size={15} className="animate-spin" />}
          {picked.size > 1 ? `Add ${picked.size} courses` : "Add course"}
        </button>
        {children}
      </div>
    </>
  );
}
