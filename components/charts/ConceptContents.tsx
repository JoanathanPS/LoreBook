"use client";

import { useMemo } from "react";
import { Zap } from "lucide-react";
import { Eyebrow } from "@/components/ui/Marginalia";
import { INK_STAGE_LABEL, inkStage } from "@/lib/study/mastery-color";
import type { GraphNode } from "./types";
import styles from "./ConceptContents.module.css";

interface Chapter {
  node: GraphNode;
  entries: Array<{ node: GraphNode; depth: number }>;
}

function isHighRisk(n: GraphNode): boolean {
  if (n.riskLevel) return n.riskLevel === "high";
  const score = n.riskScore ?? (n.examWeight ?? 3) * (1 - (n.mastery ?? 0.5));
  return score >= 2.5;
}

/**
 * The concept map as a book's table of contents: each top-level theme is a
 * chapter, its sub-concepts the sections, and the mastery percentage sits
 * where a page number would. Entries are written in pencil until learned,
 * then inked — the contents page fills in as you study.
 */
export function ConceptContents({
  courseName,
  nodes,
  selectedId,
  onSelect,
}: {
  courseName: string;
  nodes: GraphNode[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { chapters, inkedCount } = useMemo(() => {
    const ids = new Set(nodes.map((n) => n.id));
    const children = new Map<string, GraphNode[]>();
    const roots: GraphNode[] = [];
    for (const n of nodes) {
      if (n.parentId && ids.has(n.parentId) && n.parentId !== n.id) {
        const list = children.get(n.parentId) ?? [];
        list.push(n);
        children.set(n.parentId, list);
      } else {
        roots.push(n);
      }
    }

    const seen = new Set<string>();
    function collect(parentId: string, depth: number, out: Chapter["entries"]) {
      for (const child of children.get(parentId) ?? []) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        // Nest one level visually; anything deeper sits at the section level.
        out.push({ node: child, depth: Math.min(depth, 2) });
        collect(child.id, depth + 1, out);
      }
    }

    const built: Chapter[] = roots.map((root) => {
      seen.add(root.id);
      const entries: Chapter["entries"] = [];
      collect(root.id, 1, entries);
      return { node: root, entries };
    });

    const inked = nodes.filter((n) => inkStage(n.mastery) === "inked").length;
    return { chapters: built, inkedCount: inked };
  }, [nodes]);

  return (
    <div className={styles.wrap}>
      <div className={styles.page}>
        <header className={styles.head}>
          <Eyebrow>Contents</Eyebrow>
          <h2 className={styles.title}>{courseName}</h2>
          <p className={styles.meta}>
            {inkedCount} of {nodes.length} pages inked
          </p>
          <ol className={styles.key} aria-label="Ink key">
            {(["sketch", "pencil", "draft", "inked"] as const).map((stage) => (
              <li key={stage} data-ink={stage} className={styles.keyItem}>
                {INK_STAGE_LABEL[stage]}
              </li>
            ))}
          </ol>
        </header>

        <ol className={styles.chapters}>
          {chapters.map(({ node, entries }) => (
            <li key={node.id} className={styles.chapter}>
              <TocEntry node={node} depth={0} selected={selectedId === node.id} onSelect={onSelect} />
              {entries.length > 0 && (
                <ol className={styles.sections}>
                  {entries.map(({ node: child, depth }) => (
                    <li key={child.id}>
                      <TocEntry
                        node={child}
                        depth={depth}
                        selected={selectedId === child.id}
                        onSelect={onSelect}
                      />
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function TocEntry({
  node,
  depth,
  selected,
  onSelect,
}: {
  node: GraphNode;
  depth: number;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const stage = inkStage(node.mastery);
  const pct = Math.round((node.mastery ?? 0) * 100);
  const risky = isHighRisk(node);

  return (
    <button
      type="button"
      className={styles.entry}
      data-ink={stage}
      data-depth={depth}
      aria-pressed={selected}
      onClick={() => onSelect(node.id)}
    >
      <span className={styles.entryName}>
        {node.name}
        {risky && (
          <span className={styles.risk} title="High exam risk: drill recommended">
            <Zap size={11} aria-hidden="true" />
            <span className={styles.srOnly}>, high exam risk</span>
          </span>
        )}
      </span>
      <span className={styles.leader} aria-hidden="true" />
      <span className={styles.folio}>
        {pct}%<span className={styles.srOnly}> mastery, {INK_STAGE_LABEL[stage].toLowerCase()}</span>
      </span>
    </button>
  );
}
