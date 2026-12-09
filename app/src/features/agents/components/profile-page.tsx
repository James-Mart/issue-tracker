import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import type {
  CatalogInjectEntry,
  CatalogProfile,
  CatalogRole,
} from "@server/services/capability-catalog";
import { Badge } from "@/components/ui/badge";
import { SETTINGS_HEADING_CLASS } from "@/features/issues/components/detail-section";
import { cn } from "@/lib/utils/cn";
import { formatRoleCount } from "../lib/catalog-display";
import { agentsCatalogRolePath } from "../lib/links";
import {
  AbilityPills,
  CatalogChipList,
  CatalogEmptyValue,
  InstructionLabel,
  SessionTag,
} from "./catalog-primitives";

function InstructionsGroup({
  entries,
}: {
  entries: readonly CatalogInjectEntry[];
}) {
  return (
    <section className="space-y-2">
      <h3 className={SETTINGS_HEADING_CLASS}>Instructions</h3>
      {entries.length === 0 ? (
        <CatalogEmptyValue />
      ) : (
        <ul className="divide-y divide-border/60 rounded-lg border border-border bg-secondary/20">
          {entries.map((entry) => (
            <li key={`${entry.kind}:${entry.path}`} className="px-3 py-2">
              <InstructionLabel
                kind={entry.kind}
                path={entry.path}
                className="flex w-full justify-between gap-3"
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ChipGroup({
  title,
  items,
}: {
  title: string;
  items: readonly string[];
}) {
  return (
    <section className="space-y-2">
      <h3 className={SETTINGS_HEADING_CLASS}>{title}</h3>
      <CatalogChipList items={items} />
    </section>
  );
}

function UsedByAside({ roles }: { roles: readonly CatalogRole[] }) {
  return (
    <aside
      aria-label="Used by"
      data-testid="profile-used-by"
      className="overflow-hidden rounded-lg border border-border bg-secondary/20"
    >
      <div className="flex items-baseline justify-between gap-2 border-b border-border bg-secondary/50 px-3.5 py-2.5">
        <h3 className={SETTINGS_HEADING_CLASS}>Used by</h3>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {formatRoleCount(roles.length)}
        </span>
      </div>
      {roles.length === 0 ? (
        <CatalogEmptyValue className="px-3.5 py-3" />
      ) : (
        <ul className="divide-y divide-border/60">
          {roles.map((role) => (
            <li key={role.id}>
              <Link
                to={agentsCatalogRolePath(role.id)}
                data-testid={`profile-used-by-role-${role.id}`}
                className={cn(
                  "group flex items-center justify-between gap-2 px-3 py-2 no-underline transition-colors",
                  "hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  "touch:min-h-11",
                )}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium text-foreground transition-colors group-hover:text-[hsl(var(--current))]">
                    {role.title}
                  </span>
                  {role.launch.includes("session") ? <SessionTag /> : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {role.additionCount > 0 ? (
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      +{role.additionCount}
                    </span>
                  ) : (
                    <>
                      <span
                        className="font-mono text-xs text-muted-foreground/40"
                        aria-hidden
                      >
                        —
                      </span>
                      <span className="sr-only">No additions</span>
                    </>
                  )}
                  <ChevronRight
                    className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground"
                    aria-hidden
                  />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

export function ProfilePage({
  profile,
  usedByRoles,
}: {
  profile: CatalogProfile;
  usedByRoles: readonly CatalogRole[];
}) {
  return (
    <div data-testid="profile-page" className="space-y-5 p-4 shell:p-6">
      <header className="space-y-3 border-b border-border pb-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {profile.title}
            </h2>
            <Badge
              variant="secondary"
              className="font-mono text-[11px] font-normal text-muted-foreground"
            >
              Profile
            </Badge>
          </div>
          {profile.description ? (
            <p className="text-sm text-muted-foreground">
              {profile.description}
            </p>
          ) : null}
        </div>
        <AbilityPills abilities={profile.abilities} />
      </header>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_280px] xl:items-start">
        <div className="min-w-0 space-y-5">
          <InstructionsGroup entries={profile.set.inject} />
          <ChipGroup title="Tools" items={profile.set.customTools} />
          <ChipGroup title="Built-ins" items={profile.set.builtins} />
          <ChipGroup title="MCP servers" items={profile.set.mcp} />
        </div>
        <UsedByAside roles={usedByRoles} />
      </div>
    </div>
  );
}
