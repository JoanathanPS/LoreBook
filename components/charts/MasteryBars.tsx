import { InkBar } from "@/components/ui/Marginalia";
import { inkStage } from "@/lib/study/mastery-color";
import styles from "./MasteryBars.module.css";

interface MasteryRow {
  name: string;
  score: number;
}

/** Concept mastery as ink density: sketched names are faint, learned ones inked. */
export function MasteryBars({ rows }: { rows: MasteryRow[] }) {
  if (rows.length === 0) {
    return (
      <p className={styles.empty}>
        No pages written yet. Take a quiz or review flashcards and concepts will appear here.
      </p>
    );
  }

  return (
    <ul className={styles.list}>
      {rows.map((row) => (
        <li key={row.name} className={styles.row} data-ink={inkStage(row.score)}>
          <span className={styles.name} title={row.name}>
            {row.name}
          </span>
          <InkBar value={row.score} label={`${row.name} mastery`} />
        </li>
      ))}
    </ul>
  );
}
