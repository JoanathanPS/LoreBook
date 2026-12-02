"use client";

import { useEffect, useRef, useState } from "react";
import { searchSyllabus } from "@/lib/actions/syllabus";
import type { TemplateHit } from "@/lib/syllabus/templates";

/** Debounced template search. Latest query wins. */
export function useTemplateSearch(query: string, enabled = true) {
  const [hits, setHits] = useState<TemplateHit[]>([]);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (!enabled || q.length < 2) {
      setHits([]);
      setLoading(false);
      return;
    }
    const id = ++seq.current;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const found = await searchSyllabus(q);
        if (id === seq.current) setHits(found);
      } finally {
        if (id === seq.current) setLoading(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query, enabled]);

  return { hits, loading };
}
