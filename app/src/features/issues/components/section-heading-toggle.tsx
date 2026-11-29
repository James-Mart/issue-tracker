import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils/cn";

const headingClass = (compact?: boolean) =>
  cn(
    "font-display font-semibold uppercase tracking-[0.16em] text-[hsl(var(--current))]",
    compact ? "text-[10px]" : "text-[11px]",
  );

function HeadingCount({ label, count }: { label: string; count: number }) {
  return (
    <>
      {label}
      <span className="ml-2 font-mono text-[11px] tabular-nums text-muted-foreground">
        {count}
      </span>
    </>
  );
}

/** Section title with a count. Pass `onToggle` to make it collapse. */
export function BucketHeadingToggle({
  id,
  label,
  count,
  compact,
  expanded = false,
  onToggle,
}: {
  id: string;
  label: string;
  count: number;
  compact?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
}) {
  if (onToggle === undefined) {
    return (
      <h2 id={id} className={cn("px-1 py-0.5", headingClass(compact))}>
        <HeadingCount label={label} count={count} />
      </h2>
    );
  }
  const bodyId = `${id}-body`;
  return (
    <button
      type="button"
      id={id}
      aria-expanded={expanded}
      aria-controls={bodyId}
      onClick={onToggle}
      className={cn(
        "flex w-full items-center gap-2 rounded px-1 py-0.5 text-left",
        "hover:bg-[hsl(var(--panel-2))]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      <span className={headingClass(compact)}>
        <HeadingCount label={label} count={count} />
      </span>
      {expanded ? (
        <ChevronDown
          className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
      ) : (
        <ChevronRight
          className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
      )}
    </button>
  );
}
