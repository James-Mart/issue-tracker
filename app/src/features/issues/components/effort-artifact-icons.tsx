import type { ReactNode } from "react";
import type { EffortArtifacts } from "@server/services/efforts";
import { buttonVariants } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils/cn";
import {
  EFFORT_ARTIFACT_CATALOG,
  EFFORT_ARTIFACT_KEYS,
  type EffortArtifactKey,
} from "../lib/effort-artifact-catalog";
import { effortArtifactPhrase } from "../lib/effort-detail";

function ArtifactPhraseTooltip({
  meaning,
  children,
}: {
  meaning: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{meaning}</TooltipContent>
    </Tooltip>
  );
}

function EffortArtifactIcon({
  artifactKey,
  present,
  variant,
}: {
  artifactKey: EffortArtifactKey;
  present: boolean;
  variant: "outline" | "ghost";
}) {
  const artifact = EFFORT_ARTIFACT_CATALOG[artifactKey];
  const meaning = effortArtifactPhrase(artifact.phrase, present);
  const Icon = artifact.icon;
  return (
    <ArtifactPhraseTooltip meaning={meaning}>
      <span
        tabIndex={0}
        aria-label={meaning}
        data-testid={`effort-artifact-${artifactKey}`}
        data-present={present}
        className={cn(
          buttonVariants({ variant, size: "icon-sm", interactive: false }),
          !present && "opacity-40",
        )}
      >
        <Icon aria-hidden />
      </span>
    </ArtifactPhraseTooltip>
  );
}

/** Four artifact icons; tooltips carry the status phrase. */
export function EffortArtifactIcons({
  artifacts,
  variant = "outline",
  className,
}: {
  artifacts: EffortArtifacts;
  variant?: "outline" | "ghost";
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      {EFFORT_ARTIFACT_KEYS.map((key) => (
        <EffortArtifactIcon
          key={key}
          artifactKey={key}
          present={artifacts[key]}
          variant={variant}
        />
      ))}
    </div>
  );
}
