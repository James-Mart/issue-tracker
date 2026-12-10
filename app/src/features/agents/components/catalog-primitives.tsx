import { useId, useState, type ComponentType, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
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
  muted = false,
  className,
}: {
  kind: InstructionKind;
  path: string;
  muted?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn("inline-flex items-baseline gap-2", className)}
      title={path}
    >
      <span
        className={cn(
          "min-w-0 truncate font-mono text-xs",
          muted ? "text-muted-foreground" : "text-foreground",
        )}
      >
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

export function CatalogBorderedList({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <ul
      className={cn(
        "divide-y divide-border/60 rounded-lg border border-border bg-secondary/20",
        className,
      )}
    >
      {children}
    </ul>
  );
}

function CatalogAddedBadge({
  added = false,
  className,
  children,
}: {
  added?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Badge
      variant="secondary"
      data-added={added ? "true" : undefined}
      className={cn(
        added && "gap-1.5 border-[hsl(var(--rail-lit))] text-foreground",
        className,
      )}
    >
      {added ? <AddedMark /> : null}
      {children}
    </Badge>
  );
}

export function CatalogChipList({
  items,
  added = false,
  className,
}: {
  items: readonly string[];
  added?: boolean;
  className?: string;
}) {
  if (items.length === 0) {
    return <CatalogEmptyValue />;
  }
  return (
    <ul className={cn("flex flex-wrap gap-1.5", className)}>
      {items.map((item) => (
        <li key={item}>
          <CatalogAddedBadge added={added} className="font-mono font-normal">
            <span>{item}</span>
          </CatalogAddedBadge>
        </li>
      ))}
    </ul>
  );
}

/** Shared collapsible fold row that starts collapsed and expands in place. */
export function CatalogFoldRow({
  label,
  defaultOpen = false,
  testId,
  className,
  children,
}: {
  label: string;
  defaultOpen?: boolean;
  testId?: string;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        data-testid={testId}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-sm py-1 text-xs tabular-nums text-muted-foreground transition-colors",
          "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11",
        )}
      >
        {open ? (
          <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <ChevronRight className="size-3.5 shrink-0" aria-hidden />
        )}
        <span>{label}</span>
      </button>
      {open ? (
        <div id={contentId} className="mt-2">
          {children}
        </div>
      ) : null}
    </div>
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
    <CatalogAddedBadge
      added={added}
      className={cn("gap-1.5 font-medium", className)}
    >
      <AbilityIcon
        ability={ability}
        className={added ? "text-foreground" : "text-muted-foreground"}
      />
      <span>{abilityLabel(ability)}</span>
    </CatalogAddedBadge>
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
