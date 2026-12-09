import { useEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import type {
  CapabilityCatalog,
  CatalogProfile,
  CatalogRole,
} from "@server/services/capability-catalog";
import { PageShell } from "@/components/page-shell";
import {
  DetailEyebrow,
  SETTINGS_HEADING_CLASS,
} from "@/features/issues/components/detail-section";
import {
  ShellInlineFault,
  ShellLoadingState,
  ShellState,
} from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { useFillViewportBelow } from "@/hooks/use-fill-viewport-below";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils/cn";
import {
  tabTitleEntityName,
  useTabTitle,
} from "@/lib/tab-title/use-tab-title";
import { useCapabilityCatalogQuery } from "../api/queries";
import { firstSentence } from "../lib/catalog-display";
import {
  AGENTS_CATALOG_PATH,
  agentsCatalogComparePath,
  agentsCatalogEntryPath,
  type AgentsCatalogSelection,
} from "../lib/links";
import { CapabilityCatalogContract } from "./capability-catalog-contract";
import { ProfileComparison } from "./profile-comparison";
import { ProfilePage } from "./profile-page";

type ResolvedDetail =
  | { kind: "compare" }
  | { kind: "profile"; profile: CatalogProfile; usedByRoles: CatalogRole[] }
  | { kind: "role"; role: CatalogRole; profile: CatalogProfile }
  | { kind: "missing" };

interface ResolvedDetailMeta {
  mobileTitle: string;
  tabTitle: string;
  ariaLabel: string;
  showDesktopBar: boolean;
}

function rolesForProfile(
  profile: CatalogProfile,
  roles: readonly CatalogRole[],
): CatalogRole[] {
  const byId = new Map(roles.map((role) => [role.id, role]));
  return profile.roleIds
    .map((id) => byId.get(id))
    .filter((role): role is CatalogRole => role !== undefined);
}

function resolveDetail(
  catalog: CapabilityCatalog,
  selection: AgentsCatalogSelection,
  isMobile: boolean,
): ResolvedDetail | null {
  if (selection.kind === "list") {
    return isMobile ? null : { kind: "compare" };
  }
  if (selection.kind === "compare") {
    return { kind: "compare" };
  }
  if (selection.kind === "profile") {
    const profile = catalog.profiles.find((entry) => entry.id === selection.id);
    return profile
      ? {
          kind: "profile",
          profile,
          usedByRoles: rolesForProfile(profile, catalog.roles),
        }
      : { kind: "missing" };
  }
  const role = catalog.roles.find((entry) => entry.id === selection.id);
  if (!role) return { kind: "missing" };
  const profile = catalog.profiles.find((entry) => entry.id === role.profileId);
  if (!profile) return { kind: "missing" };
  return { kind: "role", role, profile };
}

function resolvedDetailMeta(detail: ResolvedDetail): ResolvedDetailMeta {
  switch (detail.kind) {
    case "compare":
      return {
        mobileTitle: "Compare profiles",
        tabTitle: "Compare profiles",
        ariaLabel: "Compare profiles",
        showDesktopBar: false,
      };
    case "profile":
      return {
        mobileTitle: detail.profile.title,
        tabTitle: tabTitleEntityName(detail.profile.title, detail.profile.id),
        ariaLabel: `${detail.profile.title} profile`,
        showDesktopBar: false,
      };
    case "role":
      return {
        mobileTitle: detail.role.id,
        tabTitle: tabTitleEntityName(detail.role.id, detail.role.id),
        ariaLabel: "Resolved contract",
        showDesktopBar: true,
      };
    case "missing":
      return {
        mobileTitle: "Missing entry",
        tabTitle: "Agents",
        ariaLabel: "Resolved contract",
        showDesktopBar: true,
      };
  }
}

function CatalogHeader() {
  return (
    <header>
      <DetailEyebrow>Agents</DetailEyebrow>
      <h1 className="font-display text-xl font-semibold text-foreground">
        Capability catalog
      </h1>
      <p className="max-w-[72ch] text-sm text-muted-foreground">
        Profiles, roles, and resolved contracts.
      </p>
    </header>
  );
}

function CatalogRow({
  to,
  title,
  description,
  selected,
  testId,
}: {
  to: string;
  title: string;
  description?: string;
  selected: boolean;
  testId: string;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!selected) return;
    ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <Link
      ref={ref}
      to={to}
      aria-current={selected ? "true" : undefined}
      data-testid={testId}
      className={cn(
        "block rounded-lg border px-3 py-2.5 no-underline transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11",
        selected
          ? "border-[hsl(var(--current))] bg-[hsl(var(--current)/0.08)]"
          : "border-border bg-card hover:border-[hsl(var(--rail-lit))]",
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium text-foreground">
          {title}
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground shell:hidden"
          aria-hidden
        />
      </span>
      {description ? (
        <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
          {firstSentence(description)}
        </span>
      ) : null}
    </Link>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h2 className={`px-1 pb-1 pt-4 ${SETTINGS_HEADING_CLASS}`}>{children}</h2>
  );
}

function CatalogList({
  catalog,
  selection,
  isMobile,
}: {
  catalog: CapabilityCatalog;
  selection: AgentsCatalogSelection;
  isMobile: boolean;
}) {
  const compareSelected =
    selection.kind === "compare" || (!isMobile && selection.kind === "list");

  return (
    <nav
      aria-label="Capability catalog"
      data-testid="capability-catalog-list"
      className={cn(
        "flex min-h-0 flex-col",
        isMobile ? "flex-1" : "w-80 shrink-0 border-r border-border",
      )}
    >
      {isMobile ? null : (
        <div className="shrink-0 border-b border-border px-4 py-3">
          <h2 className="text-sm font-medium text-foreground">Catalog</h2>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <ul className="space-y-2">
          <li>
            <CatalogRow
              to={agentsCatalogComparePath()}
              title="Compare profiles"
              selected={compareSelected}
              testId="catalog-entry-compare"
            />
          </li>
        </ul>
        <SectionLabel>Profiles</SectionLabel>
        <ul className="space-y-2">
          {catalog.profiles.map((profile) => (
            <li key={profile.id}>
              <CatalogRow
                to={agentsCatalogEntryPath({
                  kind: "profile",
                  id: profile.id,
                })}
                title={profile.title}
                description={profile.description}
                selected={
                  selection.kind === "profile" && selection.id === profile.id
                }
                testId={`catalog-entry-profile-${profile.id}`}
              />
            </li>
          ))}
        </ul>
        <SectionLabel>
          Roles{" "}
          <span className="tabular-nums">{catalog.roles.length}</span>
        </SectionLabel>
        <ul className="space-y-2">
          {catalog.roles.map((role) => (
            <li key={role.id}>
              <CatalogRow
                to={agentsCatalogEntryPath({ kind: "role", id: role.id })}
                title={role.title}
                description={role.description}
                selected={selection.kind === "role" && selection.id === role.id}
                testId={`catalog-entry-role-${role.id}`}
              />
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

function DetailPane({
  catalog,
  detail,
  meta,
  isMobile,
}: {
  catalog: CapabilityCatalog;
  detail: ResolvedDetail;
  meta: ResolvedDetailMeta;
  isMobile: boolean;
}) {
  const navigate = useNavigate();
  const showHeaderBar = isMobile || meta.showDesktopBar;

  return (
    <section
      aria-label={meta.ariaLabel}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {showHeaderBar ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3">
          {isMobile ? (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 h-7 gap-1 px-2"
              onClick={() => navigate(AGENTS_CATALOG_PATH)}
              aria-label="Back to catalog"
              data-testid="catalog-back"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
          ) : null}
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
            {isMobile ? meta.mobileTitle : "Resolved contract"}
          </h2>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {detail.kind === "compare" ? (
          <ProfileComparison catalog={catalog} />
        ) : detail.kind === "profile" ? (
          <ProfilePage
            profile={detail.profile}
            usedByRoles={detail.usedByRoles}
          />
        ) : detail.kind === "missing" ? (
          <ShellState
            className="m-4 border-0 bg-transparent px-4 py-8 shadow-none"
            eyebrow="Missing"
            title="This entry is not in the catalog."
            detail="It is not a profile or a role."
          />
        ) : (
          <CapabilityCatalogContract
            target={{ role: detail.role, profile: detail.profile }}
          />
        )}
      </div>
    </section>
  );
}

function catalogSelection(
  pathname: string,
  profileId: string | undefined,
  roleId: string | undefined,
): AgentsCatalogSelection {
  if (profileId !== undefined) return { kind: "profile", id: profileId };
  if (roleId !== undefined) return { kind: "role", id: roleId };
  if (pathname === agentsCatalogComparePath()) return { kind: "compare" };
  return { kind: "list" };
}

function CapabilityCatalogView({ catalog }: { catalog: CapabilityCatalog }) {
  const { pathname } = useLocation();
  const { profileId, roleId } = useParams<{
    profileId?: string;
    roleId?: string;
  }>();
  const isMobile = useIsMobile();
  const selection = catalogSelection(pathname, profileId, roleId);
  const detail = resolveDetail(catalog, selection, isMobile);
  const detailMeta = detail ? resolvedDetailMeta(detail) : null;
  const showList = !isMobile || selection.kind === "list";
  useTabTitle(detailMeta ? detailMeta.tabTitle : "Agents", detail ? "Agents" : undefined);
  const frameRef = useRef<HTMLDivElement>(null);
  useFillViewportBelow(frameRef);

  return (
    <div ref={frameRef} className="flex min-h-0 flex-col overflow-hidden">
      <PageShell className="min-h-0 max-w-6xl flex-1 gap-4 overflow-hidden py-6">
        {showList ? <CatalogHeader /> : null}
        <div
          className={cn(
            "flex min-h-0 flex-1 overflow-hidden rounded-lg border border-border bg-card",
            !isMobile && "flex-row",
          )}
        >
          {showList ? (
            <CatalogList
              catalog={catalog}
              selection={selection}
              isMobile={isMobile}
            />
          ) : null}
          {detail && detailMeta ? (
            <DetailPane
              catalog={catalog}
              detail={detail}
              meta={detailMeta}
              isMobile={isMobile}
            />
          ) : null}
        </div>
      </PageShell>
    </div>
  );
}

export function CapabilityCatalogPage() {
  const catalog = useCapabilityCatalogQuery();
  if (catalog.isPending) {
    return (
      <PageShell>
        <ShellLoadingState label="Loading capability catalog…" />
      </PageShell>
    );
  }
  if (catalog.isError || !catalog.data) {
    return (
      <PageShell>
        <ShellInlineFault
          message={
            catalog.error?.message ?? "Could not load the capability catalog."
          }
          hint="Reload the page to read the capability document again."
        />
      </PageShell>
    );
  }
  return <CapabilityCatalogView catalog={catalog.data} />;
}
