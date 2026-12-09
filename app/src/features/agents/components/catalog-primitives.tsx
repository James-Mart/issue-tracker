import type { ComponentType } from "react";
import {
  GitBranch,
  Globe,
  Layers,
  Pencil,
  Search,
  Terminal,
} from "lucide-react";
import type { Ability } from "@server/capability-abilities";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils/cn";
import {
  abilityLabel,
  CATALOG_ABILITIES,
  READS_ONLY_LABEL,
} from "../lib/catalog-display";

const ABILITY_ICONS: Record<Ability, ComponentType<{ className?: string }>> = {
  editFiles: Pencil,
  runCommands: Terminal,
  delegate: GitBranch,
  verificationStack: Layers,
  driveBrowser: Globe,
  searchWeb: Search,
};

export function AbilityIcon({
  ability,
  className,
}: {
  ability: Ability;
  className?: string;
}) {
  const Icon = ABILITY_ICONS[ability];
  return <Icon className={cn("size-3.5 shrink-0", className)} aria-hidden />;
}

export function AbilityLabel({
  ability,
  className,
}: {
  ability: Ability;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 text-sm text-foreground",
        className,
      )}
    >
      <AbilityIcon ability={ability} className="text-muted-foreground" />
      <span>{abilityLabel(ability)}</span>
    </span>
  );
}

/** Six ability glyphs in canonical order, lit when granted and dimmed when not. */
export function AbilityGlyphRow({
  abilities,
  className,
}: {
  abilities: readonly Ability[];
  className?: string;
}) {
  const granted = new Set(abilities);
  const summary =
    abilities.length > 0
      ? abilities.map(abilityLabel).join(", ")
      : READS_ONLY_LABEL;

  return (
    <span
      className={cn("inline-flex items-center gap-1", className)}
      role="img"
      aria-label={summary}
      title={summary}
    >
      {CATALOG_ABILITIES.map((ability) => {
        const active = granted.has(ability);
        return (
          <AbilityIcon
            key={ability}
            ability={ability}
            className={cn(
              "size-3",
              active ? "text-foreground" : "text-muted-foreground/30",
            )}
          />
        );
      })}
    </span>
  );
}

/** Shared "+" mark for entries and abilities added by a role's extension. */
export function AddedMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "font-mono text-xs font-semibold leading-none text-foreground",
        className,
      )}
    >
      +
    </span>
  );
}

export function AbilityPill({
  ability,
  added = false,
  className,
}: {
  ability: Ability;
  added?: boolean;
  className?: string;
}) {
  return (
    <Badge
      variant="secondary"
      className={cn(
        "gap-1.5 font-medium",
        added && "border-[hsl(var(--rail-lit))] text-foreground",
        className,
      )}
    >
      {added ? <AddedMark /> : null}
      <AbilityIcon
        ability={ability}
        className={added ? "text-foreground" : "text-muted-foreground"}
      />
      <span>{abilityLabel(ability)}</span>
    </Badge>
  );
}

export function AbilityPills({
  abilities,
  addedAbilities = [],
  className,
}: {
  abilities: readonly Ability[];
  addedAbilities?: readonly Ability[];
  className?: string;
}) {
  if (abilities.length === 0) {
    return (
      <div className={cn("flex flex-wrap gap-1.5", className)}>
        <Badge variant="secondary" className="font-medium text-muted-foreground">
          {READS_ONLY_LABEL}
        </Badge>
      </div>
    );
  }

  const addedSet = new Set(addedAbilities);
  return (
    <div className={cn("flex flex-wrap gap-1.5", className)}>
      {abilities.map((ability) => (
        <AbilityPill
          key={ability}
          ability={ability}
          added={addedSet.has(ability)}
        />
      ))}
    </div>
  );
}
