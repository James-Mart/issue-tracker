import { useState } from "react";
import type { EffortArtifacts } from "@server/services/efforts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import {
  EFFORT_ARTIFACT_CATALOG,
  EFFORT_ARTIFACT_KEYS,
  type EffortArtifactKey,
} from "../lib/effort-artifact-catalog";
import { effortArtifactPhrase } from "../lib/effort-detail";

/**
 * Four artifact icons. A present icon is lit; an absent one is dimmed.
 * `narrow` keeps the tapped phrase on phone widths — desktop already has the title.
 */
export function EffortArtifactIcons({
  artifacts,
  phrase = "always",
  variant = "outline",
  className,
}: {
  artifacts: EffortArtifacts;
  phrase?: "always" | "narrow";
  variant?: "outline" | "ghost";
  className?: string;
}) {
  const [open, setOpen] = useState<EffortArtifactKey | null>(null);

  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {EFFORT_ARTIFACT_KEYS.map((key) => {
        const artifact = EFFORT_ARTIFACT_CATALOG[key];
        const present = artifacts[key];
        const meaning = effortArtifactPhrase(artifact.phrase, present);
        const Icon = artifact.icon;
        return (
          <Button
            key={key}
            type="button"
            variant={variant}
            size="icon-sm"
            aria-pressed={open === key}
            aria-label={meaning}
            title={meaning}
            data-testid={`effort-artifact-${key}`}
            data-present={present ? "true" : "false"}
            className={cn(!present && "opacity-40")}
            onClick={() => setOpen((current) => (current === key ? null : key))}
          >
            <Icon />
          </Button>
        );
      })}
      {open !== null ? (
        <p
          className={cn(
            "text-xs text-muted-foreground",
            phrase === "narrow" && "shell:hidden",
          )}
          data-testid="effort-artifact-phrase"
          aria-hidden="true"
        >
          {effortArtifactPhrase(EFFORT_ARTIFACT_CATALOG[open].phrase, artifacts[open])}
        </p>
      ) : null}
    </div>
  );
}
