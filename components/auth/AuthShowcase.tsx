import { StudyRoomDemo } from "@/components/marketing/StudyRoomDemo";
import styles from "./AuthCard.module.css";

const STOPS = [
  { color: "red", label: "Upload" },
  { color: "blue", label: "Ask" },
  { color: "green", label: "Practise" },
  { color: "teal", label: "Study together" },
  { color: "amber", label: "Exam" },
];

/** Desktop-only left column on the sign-in page: the line, and a study room on it. */
export function AuthShowcase() {
  return (
    <section className={styles.showcase} aria-label="What LoreBook does">
      <h1 className={styles.showcaseTitle}>Find the lore. Study it together.</h1>
      <ol className={styles.stops}>
        {STOPS.map((s) => (
          <li key={s.label} style={{ "--c": `var(--line-${s.color})` } as React.CSSProperties}>
            {s.label}
          </li>
        ))}
      </ol>
      <StudyRoomDemo compact />
    </section>
  );
}
