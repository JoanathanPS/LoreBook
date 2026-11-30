import Link from "next/link";
import { CalendarDays, PenLine } from "lucide-react";
import styles from "./CourseToolLinks.module.css";

/**
 * Entry points to exam-week mode and answer grading, pinned to the foot of
 * the chat sidebar. Lives outside ChatPanel so the panel can be restyled
 * independently.
 */
export function CourseToolLinks({ courseId }: { courseId: string }) {
  return (
    <nav className={styles.bar} aria-label="Exam tools">
      <Link href={`/plan/${courseId}`} className={styles.link}>
        <CalendarDays size={13} aria-hidden="true" />
        Exam plan
      </Link>
      <Link href={`/grade/${courseId}`} className={styles.link}>
        <PenLine size={13} aria-hidden="true" />
        Grade answer
      </Link>
    </nav>
  );
}
