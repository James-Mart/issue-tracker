import { Fragment, useId, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import type {
  CapabilityCatalog,
  CatalogInjectEntry,
  CatalogProfile,
} from "@server/services/capability-catalog";
import { Switch } from "@/components/ui/switch";
import { SETTINGS_HEADING_CLASS } from "@/features/issues/components/detail-section";
import { cn } from "@/lib/utils/cn";
import {
  CATALOG_ABILITIES,
  formatRoleCount,
  instructionKindLabel,
  instructionShortName,
} from "../lib/catalog-display";
import { agentsCatalogProfilePath } from "../lib/links";
import { AbilityLabel } from "./catalog-primitives";

type ComparisonGroupId =
  | "abilities"
  | "tools"
  | "builtins"
  | "mcp"
  | "instructions";

interface ComparisonRow {
  key: string;
  label: ReactNode;
  grantedBy: (profile: CatalogProfile) => boolean;
}

interface ComparisonGroup {
  id: ComparisonGroupId;
  title: string;
  countFor: (profile: CatalogProfile) => number;
  rows: ComparisonRow[];
}

function collectUniqueInOrder<T>(
  profiles: readonly CatalogProfile[],
  extract: (profile: CatalogProfile) => readonly T[],
  keyOf: (item: T) => string,
): T[] {
  const seen = new Set<string>();
  const ordered: T[] = [];
  for (const profile of profiles) {
    for (const item of extract(profile)) {
      const key = keyOf(item);
      if (seen.has(key)) continue;
      seen.add(key);
      ordered.push(item);
    }
  }
  return ordered;
}

function makeStringSetGroup(
  id: ComparisonGroupId,
  title: string,
  profiles: readonly CatalogProfile[],
  extract: (profile: CatalogProfile) => readonly string[],
): ComparisonGroup {
  const items = collectUniqueInOrder(profiles, extract, (item) => item);
  return {
    id,
    title,
    countFor: (profile) => extract(profile).length,
    rows: items.map((item) => ({
      key: item,
      label: <span className="font-mono text-xs text-foreground">{item}</span>,
      grantedBy: (profile) => extract(profile).includes(item),
    })),
  };
}

function buildComparisonGroups(
  profiles: readonly CatalogProfile[],
): ComparisonGroup[] {
  const instructions = collectUniqueInOrder<CatalogInjectEntry>(
    profiles,
    (profile) => profile.set.inject,
    (entry) => `${entry.kind}:${entry.path}`,
  );

  return [
    {
      id: "abilities",
      title: "Abilities",
      countFor: (profile) => profile.abilities.length,
      rows: CATALOG_ABILITIES.map((ability) => ({
        key: ability,
        label: <AbilityLabel ability={ability} />,
        grantedBy: (profile) => profile.abilities.includes(ability),
      })),
    },
    makeStringSetGroup("tools", "Tools", profiles, (p) => p.set.customTools),
    makeStringSetGroup("builtins", "Built-ins", profiles, (p) => p.set.builtins),
    makeStringSetGroup("mcp", "MCP servers", profiles, (p) => p.set.mcp),
    {
      id: "instructions",
      title: "Instructions",
      countFor: (profile) => profile.set.inject.length,
      rows: instructions.map((entry) => ({
        key: `${entry.kind}:${entry.path}`,
        label: (
          <span
            className="inline-flex items-baseline gap-2"
            title={entry.path}
          >
            <span className="font-mono text-xs text-foreground">
              {instructionShortName(entry.kind, entry.path)}
            </span>
            <span className="text-[11px] text-muted-foreground">
              {instructionKindLabel(entry.kind)}
            </span>
          </span>
        ),
        grantedBy: (profile) =>
          profile.set.inject.some(
            (candidate) =>
              candidate.kind === entry.kind && candidate.path === entry.path,
          ),
      })),
    },
  ];
}

function ComparisonGroupSection({
  group,
  profiles,
  isOpen,
  onlyDifferences,
  onToggle,
}: {
  group: ComparisonGroup;
  profiles: readonly CatalogProfile[];
  isOpen: boolean;
  onlyDifferences: boolean;
  onToggle: (id: ComparisonGroupId) => void;
}) {
  const sharedRows =
    profiles.length > 0
      ? group.rows.filter((row) =>
          profiles.every((profile) => row.grantedBy(profile)),
        )
      : [];
  const sharedKeys = new Set(sharedRows.map((row) => row.key));
  const visibleRows = onlyDifferences
    ? group.rows.filter((row) => !sharedKeys.has(row.key))
    : group.rows;

  return (
    <Fragment>
      <tr
        data-testid={`comparison-group-${group.id}`}
        className="border-t border-border bg-secondary"
      >
        <th
          scope="row"
          className="sticky left-0 z-10 border-r border-border bg-secondary p-0 text-left font-normal"
        >
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => onToggle(group.id)}
            className={cn(
              "flex w-full items-center gap-2 px-3.5 py-2.5 text-left transition-colors",
              SETTINGS_HEADING_CLASS,
              "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            )}
          >
            {isOpen ? (
              <ChevronDown className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" aria-hidden />
            )}
            <span>{group.title}</span>
          </button>
        </th>
        {profiles.map((profile) => {
          const count = group.countFor(profile);
          return (
            <td
              key={profile.id}
              className="px-2 py-2.5 text-center font-mono text-xs tabular-nums"
            >
              {isOpen ? null : count > 0 ? (
                <span className="text-foreground">{count}</span>
              ) : (
                <span className="text-muted-foreground/40" aria-label="0">
                  —
                </span>
              )}
            </td>
          );
        })}
      </tr>

      {isOpen ? (
        <>
          {visibleRows.length === 0 &&
          !(onlyDifferences && sharedRows.length > 0) ? (
            <tr className="border-t border-border/60 bg-card">
              <td className="sticky left-0 z-10 border-r border-border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
                None
              </td>
              <td colSpan={profiles.length} />
            </tr>
          ) : null}

          {visibleRows.map((row) => (
            <tr key={row.key} className="border-t border-border/60 bg-card">
              <th
                scope="row"
                className="sticky left-0 z-10 border-r border-border bg-card px-3.5 py-2.5 text-left font-normal"
              >
                {row.label}
              </th>
              {profiles.map((profile) => {
                const granted = row.grantedBy(profile);
                return (
                  <td key={profile.id} className="px-2 py-2.5 text-center">
                    {granted ? (
                      <>
                        <Check
                          className="mx-auto size-4 text-foreground"
                          aria-hidden
                        />
                        <span className="sr-only">Granted</span>
                      </>
                    ) : (
                      <>
                        <span
                          className="text-muted-foreground/40"
                          aria-hidden
                        >
                          —
                        </span>
                        <span className="sr-only">Not granted</span>
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}

          {onlyDifferences && sharedRows.length > 0 ? (
            <tr
              data-testid={`comparison-shared-${group.id}`}
              className="border-t border-border/60 bg-card"
            >
              <td className="sticky left-0 z-10 border-r border-border bg-card px-3.5 py-2 text-xs tabular-nums text-muted-foreground">
                {sharedRows.length} shared by every profile
              </td>
              <td colSpan={profiles.length} />
            </tr>
          ) : null}
        </>
      ) : null}
    </Fragment>
  );
}

export function ProfileComparison({
  catalog,
}: {
  catalog: CapabilityCatalog;
}) {
  const switchId = useId();
  const [onlyDifferences, setOnlyDifferences] = useState(true);
  const [openGroups, setOpenGroups] = useState<
    Record<ComparisonGroupId, boolean>
  >({
    abilities: true,
    tools: false,
    builtins: false,
    mcp: false,
    instructions: false,
  });

  const groups = useMemo(
    () => buildComparisonGroups(catalog.profiles),
    [catalog.profiles],
  );
  const profiles = catalog.profiles;

  function toggleGroup(id: ComparisonGroupId) {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div data-testid="profile-comparison" className="space-y-5 p-4 shell:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Compare profiles
          </h2>
          <p className="text-sm text-muted-foreground">
            What each profile grants before a role adds to it.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2.5 pt-0.5">
          <label
            htmlFor={switchId}
            className="cursor-pointer select-none text-xs font-medium text-muted-foreground"
          >
            Only differences
          </label>
          <Switch
            id={switchId}
            checked={onlyDifferences}
            onCheckedChange={setOnlyDifferences}
          />
        </div>
      </header>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border bg-secondary">
              <th
                scope="col"
                className={cn(
                  "sticky left-0 z-20 min-w-[168px] border-r border-border bg-secondary px-3.5 py-3 text-left",
                  SETTINGS_HEADING_CLASS,
                )}
              >
                Capability
              </th>
              {profiles.map((profile) => (
                <th
                  key={profile.id}
                  scope="col"
                  className="min-w-[82px] px-2 py-3 text-center align-bottom font-normal"
                >
                  <Link
                    to={agentsCatalogProfilePath(profile.id)}
                    className="block whitespace-nowrap text-sm font-medium text-foreground no-underline transition-colors hover:text-[hsl(var(--current))] hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {profile.title}
                  </Link>
                  <span className="mt-0.5 block whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
                    {formatRoleCount(profile.roleIds.length)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {groups.map((group) => (
              <ComparisonGroupSection
                key={group.id}
                group={group}
                profiles={profiles}
                isOpen={openGroups[group.id]}
                onlyDifferences={onlyDifferences}
                onToggle={toggleGroup}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
