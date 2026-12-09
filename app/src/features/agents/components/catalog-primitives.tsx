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
  instructionKindLabel,
  instructionShortName,
  READS_ONLY_LABEL,
  type InstructionKind,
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

/** Shared `session` tag for roles launched directly by the server. */
export function SessionTag({ className }: { className?: string }) {
  return (
    <Badge
      variant="secondary"
      className={cn(
        "shrink-0 px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground",
        className,
      )}
    >
      session
    </Badge>
  );
}

export function InstructionLabel({
  kind,
  path,
  className,
}: {
  kind: InstructionKind;
  path: string;
  className?: string;
}) {
  return (
    <span
      className={cn("inline-flex items-baseline gap-2", className)}
      title={path}
    >
      <span className="min-w-0 truncate font-mono text-xs text-foreground">
        {instructionShortName(kind, path)}
      </span>
      <span className="shrink-0 text-[11px] text-muted-foreground">
        {instructionKindLabel(kind)}
      </span>
    </span>
  );
}

export function CatalogEmptyValue({ className }: { className?: string }) {
  return (
    <p className={cn("text-sm text-muted-foreground", className)}>None</p>
  );
}

export function CatalogChipList({
  items,
  className,
}: {
  items: readonly string[];
  className?: string;
}) {
  if (items.length === 0) {
    return <CatalogEmptyValue />;
  }
  return (
    <ul className={cn("flex flex-wrap gap-1.5", className)}>
      {items.map((item) => (
        <li key={item}>
          <Badge variant="secondary" className="font-mono font-normal">
            {item}
          </Badge>
        </li>
      ))}
    </ul>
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
