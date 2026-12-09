import type { TraceSummary } from "@server/schemas/trace";
import { Badge, type BadgeProps } from "@/components/ui/badge";

type TraceState = TraceSummary["state"];

const STATE_BADGES: Record<
  TraceState,
  { label: string; variant: NonNullable<BadgeProps["variant"]> }
> = {
  ok: { label: "OK", variant: "done" },
  error: { label: "Error", variant: "blocked" },
  settled: { label: "Settled", variant: "done" },
  unsettled: { label: "Unsettled", variant: "warn" },
  superseded: { label: "Superseded", variant: "secondary" },
};

/** The outcome of a server request or a CLI invocation, or how a client interaction ended. */
export function TraceStateBadge({ state }: { state: TraceState }) {
  const { label, variant } = STATE_BADGES[state];
  return <Badge variant={variant}>{label}</Badge>;
}
