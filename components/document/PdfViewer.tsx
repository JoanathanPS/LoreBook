"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./PdfViewer.module.css";

type Props = {
  url: string;
  title: string;
  initialPage?: number;
  /** Class for the native <iframe> used where the browser has its own PDF viewer. */
  frameClassName?: string;
  /** Take the parent's height instead of a fixed one (the source panel in chat). */
  fill?: boolean;
};

/**
 * Desktop browsers render PDFs inline, so they keep the native viewer (search,
 * zoom, print). Mobile browsers and the Android app's WebView can't: an iframe
 * there is a blank box. Those get the pages drawn with pdf.js instead.
 */
export function PdfViewer({ url, title, initialPage = 1, frameClassName, fill = false }: Props) {
  const [mode, setMode] = useState<"pending" | "native" | "canvas">("pending");

  useEffect(() => {
    setMode(navigator.pdfViewerEnabled ? "native" : "canvas");
  }, []);

  if (mode === "pending") return <div className={frameClassName} aria-busy="true" />;
  if (mode === "native") {
    return <iframe key={initialPage} src={`${url}#page=${initialPage}`} className={frameClassName} title={title} />;
  }
  return <CanvasPdf url={url} title={title} initialPage={initialPage} fill={fill} />;
}

function CanvasPdf({
  url,
  title,
  initialPage,
  fill,
}: {
  url: string;
  title: string;
  initialPage: number;
  fill: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [pageCount, setPageCount] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    let observer: IntersectionObserver | null = null;
    let destroy: (() => void) | null = null;

    (async () => {
      try {
        // Legacy build: the standard one needs JS newer than many phones' WebViews (Chrome 133 fails).
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
        const task = pdfjs.getDocument({ url });
        destroy = () => void task.destroy();
        const pdf = await task.promise;
        if (cancelled) return;

        setPageCount(pdf.numPages);
        container.replaceChildren();

        // Size every page slot from page 1 so the scroll position is stable
        // before pages render; draw each page only when it nears the viewport.
        const first = await pdf.getPage(1);
        const base = first.getViewport({ scale: 1 });
        const slots: HTMLDivElement[] = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const slot = document.createElement("div");
          slot.className = styles.page;
          slot.style.aspectRatio = `${base.width} / ${base.height}`;
          slot.dataset.page = String(n);
          slot.setAttribute("aria-label", `Page ${n}`);
          container.appendChild(slot);
          slots.push(slot);
        }

        const rendered = new Set<number>();
        const renderPage = async (n: number, slot: HTMLDivElement) => {
          if (rendered.has(n)) return;
          rendered.add(n);
          const page = await pdf.getPage(n);
          if (cancelled) return;
          const cssWidth = slot.clientWidth || container.clientWidth;
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const viewport = page.getViewport({ scale: (cssWidth / page.getViewport({ scale: 1 }).width) * dpr });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          slot.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
          slot.appendChild(canvas);
          await page.render({ canvas, viewport }).promise;
        };

        observer = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              const slot = entry.target as HTMLDivElement;
              void renderPage(Number(slot.dataset.page), slot);
            }
          },
          { root: container, rootMargin: "200% 0px" },
        );
        slots.forEach((slot) => observer!.observe(slot));

        setStatus("ready");
        const target = slots[Math.min(Math.max(initialPage, 1), slots.length) - 1];
        if (target && initialPage > 1) container.scrollTop = target.offsetTop - container.offsetTop;
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      observer?.disconnect();
      destroy?.();
    };
  }, [url, initialPage]);

  return (
    <div className={styles.wrap} data-fill={fill || undefined}>
      {status === "loading" && <p className={styles.note}>Loading PDF…</p>}
      {status === "error" && (
        <p className={styles.note}>
          This PDF couldn&apos;t be shown here. Use the button above to open the file.
        </p>
      )}
      <div ref={containerRef} className={styles.pages} role="document" aria-label={title} hidden={status === "error"} />
      {!fill && status === "ready" && pageCount > 0 && <p className={styles.count}>{pageCount} pages</p>}
    </div>
  );
}
