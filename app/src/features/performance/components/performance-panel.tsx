import type { ReactNode, Ref } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ShellInlineFault } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";

/** A titled card on the Performance page. `action` sits at the trailing edge of its header. */
export function PerformancePanel({
  headingId,
  title,
  description,
  action,
  sectionRef,
  children,
}: {
  headingId: string;
  title: string;
  description: ReactNode;
  action?: ReactNode;
  sectionRef?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  return (
    <section
      ref={sectionRef}
      aria-labelledby={headingId}
      className="scroll-mb-4 scroll-mt-16 overflow-hidden rounded-lg border border-border bg-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2
            id={headingId}
            className="font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-[hsl(var(--current))]"
          >
            {title}
          </h2>
          <div className="mt-0.5 text-xs text-muted-foreground">{description}</div>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A list row that opens a detail panel; `selected` marks the one whose panel is open. */
export function selectableRowClass(selected: boolean): string {
  return cn(
    "block w-full px-4 py-3 text-left transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    selected
      ? "bg-[hsl(var(--current)/0.08)] shadow-[inset_2px_0_0_hsl(var(--current))]"
      : "hover:bg-secondary/60",
  );
}

/** The failed read of a Performance page section, with a reload. */
export function PerformanceQueryFault({
  error,
  query,
  hint,
  className,
}: {
  error: Error;
  query: Pick<UseQueryResult, "isFetching" | "refetch">;
  hint: string;
  className?: string;
}) {
  return (
    <ShellInlineFault
      className={className}
      message={error.message}
      hint={hint}
      action={
        <Button
          variant="primary"
          disabled={query.isFetching}
          onClick={() => {
            void query.refetch();
          }}
        >
          Reload
        </Button>
      }
    />
  );
}

/** A panel's content once its read has data. Until then a loading line or a fault with a reload stands in for it. */
export function PanelQueryBody<T>({
  query,
  loadingLabel,
  faultHint,
  children,
}: {
  query: UseQueryResult<T, Error>;
  loadingLabel: string;
  faultHint: string;
  children: (data: T) => ReactNode;
}) {
  if (query.error) {
    return (
      <PerformanceQueryFault className="m-4" error={query.error} query={query} hint={faultHint} />
    );
  }
  if (query.data === undefined) {
    return (
      <p role="status" className="px-4 py-6 font-mono text-[11px] text-muted-foreground">
        {loadingLabel}
      </p>
    );
  }
  return children(query.data);
}
