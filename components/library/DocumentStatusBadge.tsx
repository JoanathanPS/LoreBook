import { Badge } from "@/components/ui/badge";

const VARIANT: Record<string, "secondary" | "outline" | "default" | "destructive"> = {
  uploaded: "secondary",
  processing: "outline",
  ready: "outline",
  error: "destructive",
};

/** "ready" is the calm, normal state: a green outline, never the brand red. */
export function DocumentStatusBadge({ status }: { status: string }) {
  return (
    <Badge
      variant={VARIANT[status] ?? "secondary"}
      style={status === "ready" ? { color: "var(--success)", borderColor: "color-mix(in oklab, var(--success) 40%, transparent)" } : undefined}
    >
      {status}
    </Badge>
  );
}
