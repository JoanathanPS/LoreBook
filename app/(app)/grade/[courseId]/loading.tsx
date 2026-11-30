import { Skeleton } from "@/components/ui/skeleton";

/** Mirrors the grade page: back link, heading, form panel, history. */
export default function GradeLoading() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      style={{ minHeight: "100dvh", padding: "2.5rem 1rem 4rem", display: "grid", justifyItems: "center", alignContent: "start" }}
    >
      <span className="sr-only">Loading answer grading…</span>
      <div style={{ width: "100%", maxWidth: "44rem", display: "grid", gap: "1.75rem" }}>
        <Skeleton style={{ width: "8rem", height: "1rem" }} />
        <div style={{ display: "grid", gap: "0.6rem" }}>
          <Skeleton style={{ width: "6rem", height: "0.75rem" }} />
          <Skeleton style={{ width: "min(24rem, 85%)", height: "2.25rem" }} />
          <Skeleton style={{ width: "min(34rem, 95%)", height: "1rem" }} />
        </div>
        <Skeleton style={{ height: "26rem", borderRadius: "var(--radius-2xl)" }} />
        <div style={{ display: "grid", gap: "0.5rem" }}>
          <Skeleton style={{ width: "9rem", height: "1.25rem" }} />
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} style={{ height: "2.75rem", borderRadius: "var(--radius-lg)" }} />
          ))}
        </div>
      </div>
    </div>
  );
}
