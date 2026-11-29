import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import {
  EFFORT_ARTIFACT_CATALOG,
  EFFORT_ARTIFACT_KEYS,
  type EffortArtifactKey,
} from "../lib/effort-artifact-catalog";
import type { ArtifactFilters, ArtifactTriState } from "../lib/structure-artifact-filters";

const SUFFIX: Record<ArtifactTriState, string | null> = {
  any: null,
  has: "Has",
  lacks: "Lacks",
};

/**
 * A lacks chip keeps a lit icon with a slash. Dimming it reads as disabled.
 */
function FilterIcon({
  icon: Icon,
  state,
  artifactKey,
}: {
  icon: LucideIcon;
  state: ArtifactTriState;
  artifactKey: EffortArtifactKey;
}) {
  const lacks = state === "lacks";
  return (
    <span
      className={cn(
        "relative inline-flex size-4 shrink-0",
        state === "any" && "text-muted-foreground",
        lacks && "text-foreground",
      )}
    >
      <Icon aria-hidden />
      {lacks ? (
        <svg
          viewBox="0 0 16 16"
          aria-hidden
          data-testid={`artifact-filter-slash-${artifactKey}`}
          className="absolute inset-0"
        >
          <line
            x1="1.5"
            y1="14.5"
            x2="14.5"
            y2="1.5"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      ) : null}
    </span>
  );
}

function ArtifactFilterChip({
  artifactKey,
  state,
  onCycle,
}: {
  artifactKey: EffortArtifactKey;
  state: ArtifactTriState;
  onCycle: (key: EffortArtifactKey) => void;
}) {
  const artifact = EFFORT_ARTIFACT_CATALOG[artifactKey];
  const suffix = SUFFIX[state];
  const lacks = state === "lacks";
  return (
    <Button
      type="button"
      size="sm"
      variant={state === "has" ? "current" : "outline"}
      aria-pressed={state !== "any"}
      data-testid={`artifact-filter-${artifactKey}`}
      data-filter-state={state}
      className={cn(
        "shrink-0 font-normal",
        state === "any" && "bg-transparent text-muted-foreground",
        lacks && "text-muted-foreground",
      )}
      onClick={() => onCycle(artifactKey)}
    >
      <FilterIcon icon={artifact.icon} state={state} artifactKey={artifactKey} />
      {artifact.label}
      {suffix ? <span className="font-mono text-xs">{suffix}</span> : null}
    </Button>
  );
}

/** Idea, Outline, Work, and Code review. Each click cycles any, has, lacks. */
export function StructureArtifactFilterBar({
  filters,
  onCycle,
}: {
  filters: ArtifactFilters;
  onCycle: (key: EffortArtifactKey) => void;
}) {
  return (
    <div
      className="flex shrink-0 items-center gap-2"
      role="group"
      aria-label="Artifact filters"
      data-testid="artifact-filter-bar"
    >
      {EFFORT_ARTIFACT_KEYS.map((key) => (
        <ArtifactFilterChip
          key={key}
          artifactKey={key}
          state={filters[key]}
          onCycle={onCycle}
        />
      ))}
    </div>
  );
}
