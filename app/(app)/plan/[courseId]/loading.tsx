import { Skeleton } from "@/components/ui/skeleton";

/** Mirrors the plan page: heading, date form, today card, upcoming days. */
export default function PlanLoading() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      style={{ minHeight: "100dvh", padding: "2.5rem 1rem 4rem", display: "grid", justifyItems: "center", alignContent: "start" }}
    >
      <span className="sr-only">Loading exam plan…</span>
      <div style={{ width: "100%", maxWidth: "44rem", display: "grid", gap: "1.75rem" }}>
        <Skeleton style={{ width: "8rem", height: "1rem" }} />
        <div style={{ display: "grid", gap: "0.6rem" }}>
          <Skeleton style={{ width: "7rem", height: "0.75rem" }} />
          <Skeleton style={{ width: "min(26rem, 85%)", height: "2.25rem" }} />
          <Skeleton style={{ width: "min(36rem, 95%)", height: "2.5rem" }} />
        </div>
        <Skeleton style={{ height: "5.5rem", borderRadius: "var(--radius-2xl)" }} />
        <Skeleton style={{ height: "12rem", borderRadius: "var(--radius-2xl)" }} />
        <div style={{ display: "grid", gap: "0.6rem" }}>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} style={{ height: "5rem", borderRadius: "var(--radius-xl)" }} />
          ))}
        </div>
      </div>
    </div>
  );
}
