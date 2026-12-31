"use client";

import type { TemplateHit } from "@/lib/syllabus/templates";
import styles from "./Syllabus.module.css";

/** Listbox of syllabus matches; keyboard handling lives in the owning input. */
export function TemplateOptions({
  id,
  hits,
  active,
  onPick,
  onHover,
}: {
  id: string;
  hits: TemplateHit[];
  active: number;
  onPick: (hit: TemplateHit) => void;
  onHover: (i: number) => void;
}) {
  if (!hits.length) return null;
  return (
    <ul id={id} role="listbox" className={styles.options}>
      {hits.map((h, i) => (
        <li
          key={h.id}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          className={styles.option}
          data-active={i === active}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(h);
          }}
          onMouseEnter={() => onHover(i)}
        >
          <span className={styles.optionCode}>{h.code}</span>
          <span className={styles.optionTitle}>{h.title}</span>
          <span className={styles.optionMeta}>
            {h.university} · {h.regulation}
            {h.status === "draft" ? " · your upload" : h.first_unit == null ? " · topics not added yet" : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}
