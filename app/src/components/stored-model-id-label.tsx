import {
  resolveRetiredPinId,
  retiredPinSuccessorMarker,
} from "@server/services/built-in-model-pins";
import { cn } from "@/lib/utils/cn";

const ID_CLASS = "min-w-0 truncate font-mono text-xs tabular-nums";

/**
 * Read-only stored model id. A retired built-in keeps the picker's muted
 * successor marker. `className` sets typography on the id text (and the
 * marker); `idClassName` colors the stored id, as the pin picker does when
 * the pin is unavailable.
 */
export function StoredModelIdLabel({
  id,
  className,
  idClassName,
}: {
  id: string;
  className?: string;
  idClassName?: string;
}) {
  const resolved = resolveRetiredPinId(id);
  const mono = cn(ID_CLASS, className);
  if (resolved === id && idClassName === undefined) {
    return <span className={mono}>{id}</span>;
  }
  return (
    <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-left">
      <span className={cn(mono, idClassName)}>{id}</span>
      {resolved !== id ? (
        <span className={cn(mono, "text-muted-foreground")}>
          {retiredPinSuccessorMarker(resolved)}
        </span>
      ) : null}
    </span>
  );
}
