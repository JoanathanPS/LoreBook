import { patternLabel, templateLabel, type CourseTemplate } from "@/lib/syllabus/types";
import { UnlinkSyllabusButton } from "./UnlinkSyllabusButton";
import styles from "./Syllabus.module.css";

/** The course's syllabus: units with hours and topics, and the exam pattern. */
export function SyllabusCard({
  template,
  courseId,
  canEdit,
}: {
  template: CourseTemplate;
  courseId: string;
  canEdit: boolean;
}) {
  const pattern = patternLabel(template.exam_pattern);
  return (
    <div className={styles.card}>
      <div className={styles.metaRow}>
        <span>{templateLabel(template)}</span>
        {template.credits != null && <span>{template.credits} credits</span>}
        {template.status === "draft" && (
          <span className={styles.badge} title="Read from your upload. Shared with classmates once reviewed.">
            Draft · from your upload
          </span>
        )}
        {canEdit && <UnlinkSyllabusButton courseId={courseId} />}
      </div>
      {pattern && <p className={styles.note}>Exam: {pattern}</p>}
      {template.units.length > 0 && (
      <ul className={styles.units}>
        {template.units.map((u) => (
          <li key={u.no} className={styles.unit}>
            <details>
              <summary>
                <span className={styles.unitNo}>Unit {u.no}</span>
                <span className={styles.unitTitle}>{u.title}</span>
                {u.hours != null && <span className={styles.unitHours}>{u.hours} h</span>}
              </summary>
              <p className={styles.topics}>{u.topics.join(" · ")}</p>
            </details>
          </li>
        ))}
      </ul>
      )}
    </div>
  );
}
