import type { ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

export const QUIET_LINK = "h-auto px-0 py-0 text-sm font-normal";

/**
 * Pairs a disabled action button with its inline muted mono reason so the
 * button and caption stay grouped when an action row wraps.
 */
export function ActionWithDisabledReason({
  reason,
  reasonId,
  reasonTestId,
  reasonCode,
  align = "baseline",
  typography = "mono",
  children,
}: {
  reason: ReactNode;
  reasonId?: string;
  reasonTestId?: string;
  reasonCode?: string;
  align?: "baseline" | "center";
  typography?: "mono" | "prose";
  children: ReactNode;
}) {
  if (reason === undefined || reason === null || reason === false || reason === "") {
    return <>{children}</>;
  }
  return (
    <span
      className={cn(
        "inline-flex flex-wrap gap-x-1.5 gap-y-0.5",
        align === "center" ? "items-center" : "items-baseline",
      )}
    >
      {children}
      <span
        id={reasonId}
        data-testid={reasonTestId}
        data-disabled-reason={reasonCode}
        className={
          typography === "prose"
            ? "text-xs text-muted-foreground"
            : "font-mono text-[11px] tabular-nums text-muted-foreground"
        }
      >
        {reason}
      </span>
    </span>
  );
}
