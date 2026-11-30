"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { Clapperboard, FileQuestion, Layers, Loader2, MoreHorizontal, ScrollText, Sigma, Sparkles } from "lucide-react";
import { deleteArtifact } from "@/lib/actions/artifacts";
import { artifactHref } from "@/lib/study/artifact-links";
import type { MadeItem, MadeKind } from "@/lib/chat/made";
import styles from "./MadeMenu.module.css";

const ICON: Record<MadeKind, typeof Layers> = {
  flashcard_deck: Layers,
  quiz: FileQuestion,
  summary: ScrollText,
  formula_sheet: Sigma,
  reel: Clapperboard,
};

function ago(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "Made" in the chat header: everything this course has made, to reopen or delete. */
export function MadeMenu({ items, onRemoved }: { items: MadeItem[]; onRemoved: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, start] = useTransition();

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      setMenuFor(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function remove(item: MadeItem) {
    if (!confirm(`Delete "${item.title}"? This can't be undone.`)) return;
    setPendingId(item.id);
    start(async () => {
      const fd = new FormData();
      fd.set("artifactId", item.id);
      await deleteArtifact(fd);
      onRemoved(item.id);
      setPendingId(null);
      setMenuFor(null);
    });
  }

  return (
    <div className={styles.wrap} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={styles.trigger} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Sparkles size={15} />
        <span>
          Made <span className={styles.count}>{items.length}</span>
        </span>
      </button>
      {open && (
        <div className={styles.menu} role="dialog" aria-label="Made in this course">
          {items.length === 0 ? (
            <p className={styles.note}>
              Nothing yet. Press <strong>Make</strong> in the message box for flashcards, a quiz or a summary.
            </p>
          ) : (
            <ul>
              {items.map((item) => {
                const Icon = ICON[item.kind] ?? ScrollText;
                const busy = pendingId === item.id;
                const ready = item.status === "ready";
                return (
                  <li key={item.id} className={styles.row} data-kind={item.kind}>
                    <Link
                      href={artifactHref(item.kind, item.id)}
                      className={styles.open}
                      aria-disabled={!ready}
                      onClick={(e) => {
                        if (!ready) e.preventDefault();
                      }}
                    >
                      <span className={styles.icon}>
                        <Icon size={15} />
                      </span>
                      <span className={styles.title}>{item.title}</span>
                      <span className={styles.meta}>
                        {item.status === "generating" ? "making…" : item.status === "error" ? "failed" : ago(item.createdAt)}
                      </span>
                    </Link>
                    {item.mine &&
                      (menuFor === item.id ? (
                        <button type="button" className={styles.delete} onClick={() => remove(item)} disabled={busy}>
                          {busy ? <Loader2 size={14} className={styles.spin} /> : "Delete"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={styles.more}
                          aria-label={`More for ${item.title}`}
                          onClick={() => setMenuFor(item.id)}
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      ))}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
