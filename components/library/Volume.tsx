import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { InkBar } from "@/components/ui/Marginalia";
import { courseAccent } from "@/lib/study/course-accent";
import styles from "./Volume.module.css";

/**
 * A course shown as a bound volume: a spine in the course's accent colour,
 * the title, how many documents are bound into it, and overall mastery as
 * an ink bar. The title links to the volume's primary action (asking).
 */
export function Volume({
  courseId,
  name,
  href,
  documentCount,
  mastery,
  badge,
  actions,
  children,
  as: Tag = "article",
  size = "default",
}: {
  courseId: string;
  name: string;
  href: string;
  documentCount: number;
  mastery: number | null;
  badge?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  as?: "article" | "li" | "div";
  size?: "default" | "compact";
}) {
  const style = { "--volume-accent": courseAccent(courseId) } as CSSProperties;

  return (
    <Tag className={styles.volume} style={style} data-size={size}>
      <span className={styles.spine} aria-hidden="true" />
      <div className={styles.body}>
        <div className={styles.top}>
          <div className={styles.titleBlock}>
            <h3 className={styles.name}>
              <Link href={href} className={styles.nameLink}>
                {name}
              </Link>
            </h3>
            <p className={styles.meta}>
              {documentCount === 1 ? "1 document" : `${documentCount} documents`}
              {badge ? <span className={styles.badge}>{badge}</span> : null}
            </p>
          </div>
          {actions ? <div className={styles.actions}>{actions}</div> : null}
        </div>
        <InkBar value={mastery} label={`${name} mastery`} showStage className={styles.ink} />
        {children}
      </div>
    </Tag>
  );
}
