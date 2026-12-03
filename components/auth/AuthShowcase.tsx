import { BookOpenCheck, Mic, Route, Users } from "lucide-react";
import styles from "./AuthCard.module.css";

const FEATURES = [
  { icon: BookOpenCheck, title: "Answers cited to the page", body: "Ask your notes anything. Every claim links back to where it came from." },
  { icon: Route, title: "Exam forecast", body: "Your syllabus as a line map, with what's most likely to come up first." },
  { icon: Mic, title: "Voice tutor and viva practice", body: "Talk it through out loud, in English, Tamil or Hindi." },
  { icon: Users, title: "Your batch, together", body: "Live quizzes, study rooms and seniors' lore for your course code." },
];

/** Desktop-only left column on the sign-in page: what LoreBook does. */
export function AuthShowcase() {
  return (
    <section className={styles.showcase} aria-label="What LoreBook does">
      <h1 className={styles.showcaseTitle}>
        Study from your own notes, <em>cited to the page.</em>
      </h1>

      <ul className={styles.features}>
        {FEATURES.map(({ icon: Icon, title, body }) => (
          <li key={title} className={styles.feature}>
            <span className={styles.featureIcon}>
              <Icon size={18} aria-hidden />
            </span>
            <span>
              <strong>{title}</strong>
              <span className={styles.featureBody}>{body}</span>
            </span>
          </li>
        ))}
      </ul>

      <figure className={styles.sample} aria-hidden>
        <p className={styles.sampleQ}>Why is the scaling factor √dₖ used in attention?</p>
        <p className={styles.sampleA}>
          It keeps dot products from growing with dimension, so softmax doesn&apos;t saturate
          <span className={styles.cite}>Lecture 7 · p. 12</span>
        </p>
      </figure>
    </section>
  );
}
