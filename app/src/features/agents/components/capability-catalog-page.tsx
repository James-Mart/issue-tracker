import { useRef, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useLocation, useParams } from "react-router-dom";
import type {
  CapabilityCatalog,
  CatalogProfile,
  CatalogRole,
} from "@server/services/capability-catalog";
import {
  ShellInlineFault,
  ShellLoadingState,
  ShellState,
} from "@/app/shell-state";
import { useFillViewportBelow } from "@/hooks/use-fill-viewport-below";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils/cn";
import {
  tabTitleEntityName,
  useTabTitle,
} from "@/lib/tab-title/use-tab-title";
import { useCapabilityCatalogQuery } from "../api/queries";
import { AGENTS_PAGE_TITLE, rolesForProfile } from "../lib/catalog-display";
import {
  AGENTS_CATALOG_PATH,
  agentsCatalogComparePath,
  agentsCatalogProfilePath,
  type AgentsCatalogSelection,
} from "../lib/links";
import { CatalogIndex } from "./catalog-index";
import { ProfileComparison } from "./profile-comparison";
import { ProfilePage } from "./profile-page";
import { RolePage } from "./role-page";

type ResolvedDetail =
  | { kind: "compare" }
  | { kind: "profile"; profile: CatalogProfile; usedByRoles: CatalogRole[] }
  | { kind: "role"; role: CatalogRole; profile: CatalogProfile }
  | { kind: "missing" };

interface ResolvedDetailMeta {
  tabTitle: string;
  tabSuffix?: string;
  ariaLabel: string;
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
        tabTitle: "Compare profiles",
        tabSuffix: AGENTS_PAGE_TITLE,
        ariaLabel: "Compare profiles",
      };
    case "profile":
      return {
        tabTitle: tabTitleEntityName(detail.profile.title, detail.profile.id),
        tabSuffix: AGENTS_PAGE_TITLE,
        ariaLabel: `${detail.profile.title} profile`,
      };
    case "role":
      return {
        tabTitle: tabTitleEntityName(detail.role.title, detail.role.id),
        tabSuffix: AGENTS_PAGE_TITLE,
        ariaLabel: `${detail.role.title} role`,
      };
    case "missing":
      return {
        tabTitle: AGENTS_PAGE_TITLE,
        ariaLabel: "Missing entry",
      };
  }
}

function mobileBackTarget(detail: ResolvedDetail): {
  to: string;
  label: string;
} {
  if (detail.kind === "role") {
    return {
      to: agentsCatalogProfilePath(detail.profile.id),
      label: detail.profile.title,
    };
  }
  return { to: AGENTS_CATALOG_PATH, label: AGENTS_PAGE_TITLE };
}

function AgentsFrame({ children }: { children: ReactNode }) {
  const frameRef = useRef<HTMLDivElement>(null);
  useFillViewportBelow(frameRef);

  return (
    <div ref={frameRef} className="flex min-h-0 flex-col overflow-hidden">
      {children}
    </div>
  );
}

function AgentsShellInset({ children }: { children: ReactNode }) {
  return (
    <AgentsFrame>
      <div className="flex min-h-0 flex-1 flex-col p-4 shell:p-6">
        {children}
      </div>
    </AgentsFrame>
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
  const backTarget = mobileBackTarget(detail);

  return (
    <section
      aria-label={meta.ariaLabel}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      {isMobile ? (
        <div className="shrink-0 border-b border-border px-3 py-2">
          <Link
            to={backTarget.to}
            data-testid="catalog-back"
            className="inline-flex min-h-9 items-center gap-2 rounded-md px-1.5 text-sm font-medium text-muted-foreground no-underline transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11"
          >
            <ArrowLeft className="size-4 shrink-0" aria-hidden />
            <span>{backTarget.label}</span>
          </Link>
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
          <RolePage
            key={detail.role.id}
            role={detail.role}
            profile={detail.profile}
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
  useTabTitle(
    detailMeta ? detailMeta.tabTitle : AGENTS_PAGE_TITLE,
    detailMeta?.tabSuffix,
  );

  return (
    <AgentsFrame>
      <div
        data-testid="agents-catalog-layout"
        className={cn(
          "flex min-h-0 flex-1 overflow-hidden",
          !isMobile && "flex-row",
        )}
      >
        {showList ? (
          <CatalogIndex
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
    </AgentsFrame>
  );
}

export function CapabilityCatalogPage() {
  const catalog = useCapabilityCatalogQuery();
  if (catalog.isPending) {
    return (
      <AgentsShellInset>
        <ShellLoadingState label="Loading agents…" />
      </AgentsShellInset>
    );
  }
  if (catalog.isError || !catalog.data) {
    return (
      <AgentsShellInset>
        <ShellInlineFault
          message={catalog.error?.message ?? "Could not load agents."}
          hint="Reload the page to try loading agents again."
        />
      </AgentsShellInset>
    );
  }
  return <CapabilityCatalogView catalog={catalog.data} />;
}
