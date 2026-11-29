import { useState } from "react";
import { Hammer, Lightbulb, ListTree, Shield, type LucideIcon } from "lucide-react";
import type { EffortArtifacts } from "@server/services/efforts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { effortArtifactPhrase } from "../lib/effort-detail";

const ARTIFACTS: readonly {
  key: keyof EffortArtifacts;
  label: "idea" | "outline" | "work" | "code review";
  icon: LucideIcon;
}[] = [
  { key: "idea", label: "idea", icon: Lightbulb },
  { key: "outline", label: "outline", icon: ListTree },
  { key: "work", label: "work", icon: Hammer },
  { key: "codeReview", label: "code review", icon: Shield },
];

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
  const [open, setOpen] = useState<keyof EffortArtifacts | null>(null);
  const shown = ARTIFACTS.find((artifact) => artifact.key === open);

  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {ARTIFACTS.map((artifact) => {
        const present = artifacts[artifact.key];
        const meaning = effortArtifactPhrase(artifact.label, present);
        const Icon = artifact.icon;
        return (
          <Button
            key={artifact.key}
            type="button"
            variant={variant}
            size="icon-sm"
            aria-pressed={open === artifact.key}
            aria-label={meaning}
            title={meaning}
            data-testid={`effort-artifact-${artifact.key}`}
            data-present={present ? "true" : "false"}
            className={cn(!present && "opacity-40")}
            onClick={() =>
              setOpen((current) => (current === artifact.key ? null : artifact.key))
            }
          >
            <Icon />
          </Button>
        );
      })}
      {shown ? (
        <p
          className={cn(
            "text-xs text-muted-foreground",
            phrase === "narrow" && "shell:hidden",
          )}
          data-testid="effort-artifact-phrase"
          aria-hidden="true"
        >
          {effortArtifactPhrase(shown.label, artifacts[shown.key])}
        </p>
      ) : null}
    </div>
  );
}
