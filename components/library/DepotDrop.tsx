"use client";

import { useEffect, useState } from "react";
import { UploadCloud, X } from "lucide-react";
import { courseLineVar } from "@/lib/course-color";
import { UploadDropzone } from "./UploadDropzone";
import styles from "./DepotDrop.module.css";

/**
 * Drop files anywhere on the page: a full-page target appears while
 * dragging, then a small sheet asks which course they belong to.
 */
export function DepotDrop({ courses }: { courses: Array<{ id: string; name: string }> }) {
  const [dragging, setDragging] = useState(false);
  const [files, setFiles] = useState<File[] | null>(null);
  const [courseId, setCourseId] = useState<string | null>(null);

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const dropped = Array.from(e.dataTransfer?.files ?? []);
      if (!dropped.length) return;
      setFiles(dropped);
      setCourseId(courses.length === 1 ? courses[0].id : null);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [courses]);

  const close = () => {
    setFiles(null);
    setCourseId(null);
  };

  return (
    <>
      {dragging && (
        <div className={styles.overlay} aria-hidden>
          <div className={styles.target}>
            <UploadCloud size={28} />
            Drop to add to a course
          </div>
        </div>
      )}

      {files && (
        <div className={styles.sheet} role="dialog" aria-label="Add files to a course">
          <div className={styles.sheetHead}>
            <strong>
              {files.length === 1 ? files[0].name : `${files.length} files`}
            </strong>
            <button type="button" className={styles.close} onClick={close} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          {!courseId ? (
            <>
              <p className={styles.ask}>Which course is this for?</p>
              <ul className={styles.choices}>
                {courses.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={styles.choice}
                      style={{ "--line": courseLineVar(c.id) } as React.CSSProperties}
                      onClick={() => setCourseId(c.id)}
                    >
                      <span className={styles.swatch} />
                      {c.name}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <UploadDropzone courseId={courseId} initialFiles={files} compact />
          )}
        </div>
      )}
    </>
  );
}
