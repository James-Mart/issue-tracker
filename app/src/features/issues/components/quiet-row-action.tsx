import type { ReactNode } from "react";

export const QUIET_LINK = "h-auto px-0 py-0 text-sm font-normal";

/**
 * Pairs a disabled action button with its inline muted mono reason so the
 * button and caption stay grouped when an action row wraps.
 */
export function ActionWithDisabledReason({
  reason,
  reasonId,
  reasonTestId,
  children,
}: {
  reason: string | undefined;
  reasonId?: string;
  reasonTestId?: string;
  children: ReactNode;
}) {
  if (!reason) return <>{children}</>;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
      {children}
      <span
        id={reasonId}
        data-testid={reasonTestId}
        className="font-mono text-[11px] tabular-nums text-muted-foreground"
      >
        {reason}
      </span>
    </span>
  );
}
