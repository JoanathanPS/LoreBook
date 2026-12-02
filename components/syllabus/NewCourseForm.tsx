"use client";

import { useId, useState } from "react";
import { Plus } from "lucide-react";
import { createCourse } from "@/lib/actions/courses";
import type { TemplateHit } from "@/lib/syllabus/templates";
import { useTemplateSearch } from "./useTemplateSearch";
import { TemplateOptions } from "./TemplateOptions";
import styles from "./Syllabus.module.css";

/**
 * "New course": type a name or a course code. Matching university syllabi
 * show up as you type; picking one starts the course from that syllabus
 * (units become Line map stations before any PDF is added). Free text still
 * makes a plain course.
 */
export function NewCourseForm({
  formClass,
  inputClass,
  buttonClass,
}: {
  formClass: string;
  inputClass: string;
  buttonClass: string;
}) {
  const listId = useId();
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<TemplateHit | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const { hits } = useTemplateSearch(name, !picked);
  const showList = open && !picked && hits.length > 0;

  function pick(hit: TemplateHit) {
    setPicked(hit);
    setName(`${hit.code} ${hit.title}`);
    setOpen(false);
  }

  return (
    <form action={createCourse} className={formClass}>
      <div className={styles.combo}>
        <input
          name="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setPicked(null);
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
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder="Course name or code, e.g. CS3491"
          aria-label="New course name or code"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList ? `${listId}-${active}` : undefined}
          autoComplete="off"
          required
          className={inputClass}
        />
        {picked && <input type="hidden" name="template_id" value={picked.id} />}
        {showList && <TemplateOptions id={listId} hits={hits} active={active} onPick={pick} onHover={setActive} />}
        {picked && (
          <span className={styles.picked}>
            {picked.university} · {picked.regulation} syllabus
          </span>
        )}
      </div>
      <button type="submit" className={buttonClass}>
        <Plus size={16} /> New course
      </button>
    </form>
  );
}
