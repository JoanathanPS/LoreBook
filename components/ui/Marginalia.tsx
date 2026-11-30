import type { ElementType, MouseEvent, ReactNode } from "react";
import Link from "next/link";
import { INK_STAGE_LABEL, inkStage } from "@/lib/study/mastery-color";
import styles from "./Marginalia.module.css";

/*
 * Typographic primitives for the "book" metaphor: an eyebrow, a page
 * heading, an ink bar (mastery as ink density) and margin notes (citations
 * set in the page margin). No client state here, so these render from both
 * server and client components; MarginNote's onOpen is only passed from
 * client components.
 */

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function Eyebrow({
  children,
  as: Tag = "span",
  className,
}: {
  children: ReactNode;
  as?: ElementType;
  className?: string;
}) {
  return <Tag className={cx(styles.eyebrow, className)}>{children}</Tag>;
}

export function PageHeading({
  eyebrow,
  title,
  lede,
  children,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  lede?: ReactNode;
  /** Actions or meta set under the heading. */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cx(styles.pageHeading, className)}>
      {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
      <h1 className={styles.pageTitle}>{title}</h1>
      {lede ? <p className={styles.lede}>{lede}</p> : null}
      {children ? <div className={styles.headingExtra}>{children}</div> : null}
    </header>
  );
}

/**
 * Mastery as ink density. `null` means nothing has been written yet: the
 * bar shows only the pencilled guide line.
 */
export function InkBar({
  value,
  label = "Mastery",
  showValue = true,
  showStage = false,
  className,
}: {
  value: number | null;
  label?: string;
  showValue?: boolean;
  showStage?: boolean;
  className?: string;
}) {
  const known = value !== null && Number.isFinite(value);
  const clamped = known ? Math.min(1, Math.max(0, value as number)) : 0;
  const pct = Math.round(clamped * 100);
  const stage = known ? inkStage(clamped) : null;
  const stageLabel = stage ? INK_STAGE_LABEL[stage] : "Not started";

  return (
    <div className={cx(styles.inkBar, className)} data-ink={stage ?? "blank"}>
      <div
        className={styles.inkTrack}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={known ? pct : undefined}
        aria-valuetext={known ? `${pct}%, ${stageLabel.toLowerCase()}` : "Not started"}
      >
        {known ? (
          <span
            className={styles.inkFill}
            style={{ width: `${Math.max(pct, 2)}%`, background: `color-mix(in oklab, var(--primary) ${Math.round(35 + clamped * 65)}%, var(--pencil))` }}
          />
        ) : null}
      </div>
      {showValue || showStage ? (
        <span className={styles.inkValue} aria-hidden="true">
          {showStage ? <span className={styles.inkStage}>{stageLabel}</span> : null}
          {showValue ? (known ? `${pct}%` : "—") : null}
        </span>
      ) : null}
    </div>
  );
}

export function MarginNotes({
  children,
  label = "Sources",
  layout = "stack",
  className,
}: {
  children: ReactNode;
  label?: string;
  /**
   * "stack": always a vertical margin column. "responsive": compact inline
   * notes, switching to the margin column when the nearest `folio` size
   * container is wide enough (see Marginalia.module.css).
   */
  layout?: "stack" | "responsive";
  className?: string;
}) {
  return (
    <ol className={cx(styles.marginNotes, className)} data-layout={layout} aria-label={label}>
      {children}
    </ol>
  );
}

/** One numbered margin note: source title + locator (page or timestamp). */
export function MarginNote({
  id,
  n,
  title,
  locator,
  href,
  onOpen,
}: {
  id?: string;
  n: number;
  title: string;
  locator?: string | null;
  href: string;
  /**
   * Called on a plain left click (no modifier keys). Call
   * `e.preventDefault()` to handle it in place, e.g. open an inline viewer;
   * modified clicks always follow `href`.
   */
  onOpen?: (e: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <li id={id} className={styles.marginNote}>
      <span className={styles.noteNum} aria-hidden="true">
        {n}
      </span>
      <Link
        href={href}
        className={styles.noteLink}
        onClick={
          onOpen
            ? (e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                onOpen(e);
              }
            : undefined
        }
      >
        <span className={styles.srOnly}>Source {n}: </span>
        <span className={styles.noteTitle}>{title}</span>
        {locator ? <span className={styles.noteLocator}>{locator}</span> : null}
      </Link>
    </li>
  );
}
