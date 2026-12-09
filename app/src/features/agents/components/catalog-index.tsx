import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  Search,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import type {
  CapabilityCatalog,
  CatalogProfile,
  CatalogRole,
} from "@server/services/capability-catalog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";
import {
  AGENTS_PAGE_TITLE,
  formatProfileCount,
  formatRoleCount,
  rolesForProfile,
} from "../lib/catalog-display";
import {
  agentsCatalogComparePath,
  agentsCatalogProfilePath,
  agentsCatalogRolePath,
  type AgentsCatalogSelection,
} from "../lib/links";
import { AbilityGlyphRow, SessionTag } from "./catalog-primitives";

function indexRowClass(selected: boolean, extra?: string): string {
  return cn(
    "group overflow-hidden rounded-md transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    selected
      ? "bg-[hsl(var(--current)/0.08)] text-foreground shadow-[inset_2px_0_0_hsl(var(--current))]"
      : "text-foreground hover:bg-secondary/50",
    extra,
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const parts = text.split(new RegExp(`(${escapeRegExp(query)})`, "gi"));
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <mark
            key={index}
            className="rounded-sm bg-muted-foreground/25 px-0.5 text-foreground"
          >
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

function useScrollIntoViewWhen<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!active) return;
    ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return ref;
}

function selectedProfileIdForSelection(
  selection: AgentsCatalogSelection,
  rolesById: ReadonlyMap<string, CatalogRole>,
): string | null {
  switch (selection.kind) {
    case "profile":
      return selection.id;
    case "role":
      return rolesById.get(selection.id)?.profileId ?? null;
    case "list":
    case "compare":
      return null;
  }
}

function useCatalogProfileExpansion(
  selectedProfileId: string | null,
  isFiltering: boolean,
) {
  const [toggleState, setToggleState] = useState<{
    selectionKey: string | null;
    overrides: Record<string, boolean>;
  }>({ selectionKey: selectedProfileId, overrides: {} });

  const activeOverrides =
    toggleState.selectionKey === selectedProfileId ? toggleState.overrides : {};

  function isExpanded(profileId: string): boolean {
    if (isFiltering) return true;
    const holdsSelection = selectedProfileId === profileId;
    return activeOverrides[profileId] ?? holdsSelection;
  }

  function toggle(profileId: string) {
    const currentlyExpanded = isExpanded(profileId);
    setToggleState({
      selectionKey: selectedProfileId,
      overrides: {
        ...activeOverrides,
        [profileId]: !currentlyExpanded,
      },
    });
  }

  function onNavigateToProfile(profileId: string) {
    if (activeOverrides[profileId] !== false) return;
    const next = { ...activeOverrides };
    delete next[profileId];
    setToggleState({
      selectionKey: selectedProfileId,
      overrides: next,
    });
  }

  return { isExpanded, toggle, onNavigateToProfile };
}

function RoleRow({
  role,
  selected,
  highlightQuery,
}: {
  role: CatalogRole;
  selected: boolean;
  highlightQuery: string;
}) {
  const ref = useScrollIntoViewWhen<HTMLAnchorElement>(selected);

  return (
    <li>
      <Link
        ref={ref}
        to={agentsCatalogRolePath(role.id)}
        aria-current={selected ? "true" : undefined}
        data-testid={`catalog-entry-role-${role.id}`}
        className={indexRowClass(
          selected,
          "flex items-center justify-between gap-2 px-2.5 py-1.5 text-[13px] no-underline touch:min-h-11",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              "truncate",
              selected
                ? "font-medium text-foreground"
                : "text-muted-foreground group-hover:text-foreground",
            )}
          >
            <HighlightedText text={role.title} query={highlightQuery} />
          </span>
          {role.launch.includes("session") ? <SessionTag /> : null}
        </span>
        {role.additionCount > 0 ? (
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
            +{role.additionCount}
          </span>
        ) : null}
      </Link>
    </li>
  );
}

function ProfileGroup({
  profile,
  roles,
  expanded,
  profileSelected,
  selectedRoleId,
  highlightQuery,
  onToggle,
  onOpenProfile,
}: {
  profile: CatalogProfile;
  roles: readonly CatalogRole[];
  expanded: boolean;
  profileSelected: boolean;
  selectedRoleId: string | null;
  highlightQuery: string;
  onToggle: () => void;
  onOpenProfile: () => void;
}) {
  const linkRef = useScrollIntoViewWhen<HTMLAnchorElement>(profileSelected);

  return (
    <li data-testid={`catalog-group-${profile.id}`}>
      <div className={indexRowClass(profileSelected, "flex items-center")}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={
            expanded ? `Collapse ${profile.title}` : `Expand ${profile.title}`
          }
          data-testid={`catalog-group-toggle-${profile.id}`}
          className={cn(
            "flex shrink-0 items-center justify-center self-stretch px-1.5 text-muted-foreground transition-colors",
            "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            "touch:min-h-11 touch:min-w-9",
          )}
        >
          {expanded ? (
            <ChevronDown className="size-3.5" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5" aria-hidden />
          )}
        </button>
        <Link
          ref={linkRef}
          to={agentsCatalogProfilePath(profile.id)}
          onClick={onOpenProfile}
          aria-current={profileSelected ? "true" : undefined}
          data-testid={`catalog-entry-profile-${profile.id}`}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 py-2 pr-2.5 text-sm no-underline",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            "touch:min-h-11",
          )}
        >
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">
            {profile.title}
          </span>
          <AbilityGlyphRow abilities={profile.abilities} className="shrink-0" />
          <span
            data-testid={`catalog-group-count-${profile.id}`}
            className="min-w-[1.25rem] shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground"
          >
            {roles.length}
          </span>
        </Link>
      </div>

      {expanded && roles.length > 0 ? (
        <ul className="ml-3.5 mt-0.5 space-y-0.5 border-l border-border/80 pl-2.5">
          {roles.map((role) => (
            <RoleRow
              key={role.id}
              role={role}
              selected={selectedRoleId === role.id}
              highlightQuery={highlightQuery}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function CatalogIndex({
  catalog,
  selection,
  isMobile,
}: {
  catalog: CapabilityCatalog;
  selection: AgentsCatalogSelection;
  isMobile: boolean;
}) {
  const [filterQuery, setFilterQuery] = useState("");
  const rolesById = useMemo(
    () => new Map(catalog.roles.map((role) => [role.id, role])),
    [catalog.roles],
  );

  const selectedRoleId = selection.kind === "role" ? selection.id : null;
  const selectedProfileId = selectedProfileIdForSelection(selection, rolesById);

  const query = filterQuery.trim();
  const isFiltering = query.length > 0;
  const lowerQuery = query.toLowerCase();
  const expansion = useCatalogProfileExpansion(selectedProfileId, isFiltering);

  const compareSelected =
    selection.kind === "compare" || (!isMobile && selection.kind === "list");

  const visibleGroups = useMemo(() => {
    const groups = catalog.profiles.map((profile) => {
      const groupRoles = rolesForProfile(profile, rolesById);
      const roles = isFiltering
        ? groupRoles.filter((role) =>
            role.title.toLowerCase().includes(lowerQuery),
          )
        : groupRoles;
      return { profile, roles };
    });
    return isFiltering
      ? groups.filter((group) => group.roles.length > 0)
      : groups;
  }, [catalog.profiles, rolesById, isFiltering, lowerQuery]);

  return (
    <nav
      aria-label={AGENTS_PAGE_TITLE}
      data-testid="capability-catalog-list"
      className={cn(
        "flex min-h-0 flex-col bg-background",
        isMobile ? "flex-1" : "w-72 shrink-0 border-r border-border",
      )}
    >
      <div className="shrink-0 space-y-2.5 px-3 pb-2.5 pt-4">
        <div className="flex items-baseline justify-between gap-2 px-1">
          <h1 className="text-base font-semibold tracking-tight text-foreground">
            {AGENTS_PAGE_TITLE}
          </h1>
          <span
            data-testid="catalog-counts"
            className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground"
          >
            {formatProfileCount(catalog.profiles.length)} ·{" "}
            {formatRoleCount(catalog.roles.length)}
          </span>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="text"
            value={filterQuery}
            onChange={(event) => setFilterQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && filterQuery) {
                event.preventDefault();
                setFilterQuery("");
              }
            }}
            placeholder="Filter roles"
            aria-label="Filter roles"
            data-testid="catalog-filter-input"
            className="h-8 pl-8 pr-7 text-xs"
          />
          {filterQuery.length > 0 ? (
            <button
              type="button"
              onClick={() => setFilterQuery("")}
              aria-label="Clear filter"
              data-testid="catalog-filter-clear"
              className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {!isFiltering ? (
          <Link
            to={agentsCatalogComparePath()}
            aria-current={compareSelected ? "true" : undefined}
            data-testid="catalog-entry-compare"
            className={indexRowClass(
              compareSelected,
              cn(
                "mb-2 flex items-center gap-2 px-2.5 py-2 text-sm no-underline touch:min-h-11",
                !compareSelected &&
                  "text-muted-foreground hover:text-foreground",
              ),
            )}
          >
            <Columns3
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate font-medium">
              Compare profiles
            </span>
            {isMobile ? (
              <ChevronRight
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden
              />
            ) : null}
          </Link>
        ) : null}

        {isFiltering && visibleGroups.length === 0 ? (
          <p
            data-testid="catalog-filter-empty"
            className="px-3 py-6 text-center text-sm text-muted-foreground"
          >
            No role matches “{query}”.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {visibleGroups.map(({ profile, roles }) => {
              const expanded = expansion.isExpanded(profile.id);
              const profileSelected =
                selection.kind === "profile" && selection.id === profile.id;

              return (
                <ProfileGroup
                  key={profile.id}
                  profile={profile}
                  roles={roles}
                  expanded={expanded}
                  profileSelected={profileSelected}
                  selectedRoleId={selectedRoleId}
                  highlightQuery={query}
                  onToggle={() => expansion.toggle(profile.id)}
                  onOpenProfile={() =>
                    expansion.onNavigateToProfile(profile.id)
                  }
                />
              );
            })}
          </ul>
        )}
      </div>
    </nav>
  );
}
