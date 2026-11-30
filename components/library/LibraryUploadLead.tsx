"use client";

import { useId, useState } from "react";
import { UploadDropzone } from "./UploadDropzone";
import styles from "./LibraryUploadLead.module.css";

/**
 * The library's one primary action: drop a file into a volume. Starts on
 * the most recently used volume; the picker only shows when there is more
 * than one to choose from.
 */
export function LibraryUploadLead({
  courses,
  defaultCourseId,
}: {
  courses: Array<{ id: string; name: string }>;
  defaultCourseId: string;
}) {
  const [courseId, setCourseId] = useState(defaultCourseId);
  const selectId = useId();
  const current = courses.find((c) => c.id === courseId) ?? courses[0];

  return (
    <section className={styles.lead} aria-labelledby={`${selectId}-heading`}>
      <div className={styles.head}>
        <h2 id={`${selectId}-heading`} className={styles.heading}>
          Add material
        </h2>
        {courses.length > 1 ? (
          <label htmlFor={selectId} className={styles.target}>
            <span>to</span>
            <select
              id={selectId}
              className={styles.select}
              value={current.id}
              onChange={(e) => setCourseId(e.target.value)}
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className={styles.target}>
            to <strong className={styles.single}>{current.name}</strong>
          </span>
        )}
      </div>
      <UploadDropzone courseId={current.id} />
    </section>
  );
}
