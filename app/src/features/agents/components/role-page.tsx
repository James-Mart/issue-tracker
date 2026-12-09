import type { ReactNode } from "react";
import type { SupportingDocKey } from "@server/issue-constants";
import type {
  CatalogInjectEntry,
  CatalogProfile,
  CatalogRole,
} from "@server/services/capability-catalog";
import { Link } from "react-router-dom";
import { CopyTextButton } from "@/features/issues/components/copy-text-button";
import { SETTINGS_HEADING_CLASS } from "@/features/issues/components/detail-section";
import { SUPPORTING_DOC_KEY_LABELS } from "@/features/issues/lib/supporting-docs";
import {
  firstSentence,
  formatAdditionCount,
  type InstructionKind,
} from "../lib/catalog-display";
import { agentsCatalogProfilePath } from "../lib/links";
import {
  AbilityPills,
  AddedMark,
  CatalogBorderedList,
  CatalogChipList,
  CatalogFoldRow,
  InstructionLabel,
  SessionTag,
} from "./catalog-primitives";

function LayeredRoleSection({
  title,
  groupKey,
  profileTitle,
  added,
  inheritedCount,
  inherited,
}: {
  title: string;
  groupKey: string;
  profileTitle: string;
  added: ReactNode;
  inheritedCount: number;
  inherited: ReactNode;
}) {
  if (!added && inheritedCount === 0) return null;

  return (
    <section data-testid={`role-group-${groupKey}`} className="space-y-2">
      <h3 className={SETTINGS_HEADING_CLASS}>{title}</h3>
      {added}
      {inheritedCount > 0 ? (
        <CatalogFoldRow
          label={`${inheritedCount} from ${profileTitle}`}
          testId={`role-fold-${groupKey}`}
        >
          {inherited}
        </CatalogFoldRow>
      ) : null}
    </section>
  );
}

function ProjectDocsGroup({ docs }: { docs: readonly SupportingDocKey[] }) {
  if (docs.length === 0) return null;

  return (
    <section data-testid="role-group-project-docs" className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className={SETTINGS_HEADING_CLASS}>Project docs</h3>
        <span className="text-xs text-muted-foreground">
          Read from each Project
        </span>
      </div>
      <CatalogBorderedList>
        {docs.map((key) => (
          <li
            key={key}
            className="flex items-baseline justify-between gap-3 px-3 py-2"
          >
            <span className="flex min-w-0 items-baseline gap-2.5">
              <AddedMark className="w-3 shrink-0 text-center" />
              <span className="truncate text-sm font-medium text-foreground">
                {SUPPORTING_DOC_KEY_LABELS[key]}
              </span>
            </span>
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              {key}
            </span>
          </li>
        ))}
      </CatalogBorderedList>
    </section>
  );
}

function InstructionListRow({
  kind,
  path,
  marked = false,
  muted = false,
}: {
  kind: InstructionKind;
  path: string;
  marked?: boolean;
  muted?: boolean;
}) {
  return (
    <li className="flex items-baseline gap-2.5 py-0.5">
      {marked ? (
        <AddedMark className="w-3 shrink-0 text-center" />
      ) : (
        <span className="w-3 shrink-0" aria-hidden />
      )}
      <InstructionLabel
        kind={kind}
        path={path}
        muted={muted}
        className="flex min-w-0 flex-1 justify-between gap-3"
      />
    </li>
  );
}

function InstructionsGroup({
  roleBodyPath,
  addedEntries,
  inheritedEntries,
  profileTitle,
}: {
  roleBodyPath: string | undefined;
  addedEntries: readonly CatalogInjectEntry[];
  inheritedEntries: readonly CatalogInjectEntry[];
  profileTitle: string;
}) {
  const hasVisibleRows = Boolean(roleBodyPath) || addedEntries.length > 0;

  return (
    <LayeredRoleSection
      title="Instructions"
      groupKey="instructions"
      profileTitle={profileTitle}
      added={
        hasVisibleRows ? (
          <ul className="space-y-1.5">
            {roleBodyPath ? (
              <InstructionListRow kind="roleBody" path={roleBodyPath} />
            ) : null}
            {addedEntries.map((entry) => (
              <InstructionListRow
                key={`${entry.kind}:${entry.path}`}
                kind={entry.kind}
                path={entry.path}
                marked
              />
            ))}
          </ul>
        ) : null
      }
      inheritedCount={inheritedEntries.length}
      inherited={
        <ul className="space-y-1.5">
          {inheritedEntries.map((entry) => (
            <InstructionListRow
              key={`${entry.kind}:${entry.path}`}
              kind={entry.kind}
              path={entry.path}
              muted
            />
          ))}
        </ul>
      }
    />
  );
}

export function RolePage({
  role,
  profile,
}: {
  role: CatalogRole;
  profile: CatalogProfile;
}) {
  const purpose = role.description ? firstSentence(role.description).trim() : "";
  const roleBodyPath = role.effective.find(
    (entry) => entry.kind === "roleBody",
  )?.value;
  const chipGroups = [
    {
      title: "Tools",
      groupKey: "tools",
      added: role.extension.customTools,
      inherited: profile.set.customTools,
    },
    {
      title: "Built-ins",
      groupKey: "builtins",
      added: role.extension.builtins,
      inherited: profile.set.builtins,
    },
    {
      title: "MCP servers",
      groupKey: "mcp",
      added: role.extension.mcp,
      inherited: profile.set.mcp,
    },
  ] as const;

  return (
    <div
      data-testid="role-page"
      className="max-w-[var(--content-max)] space-y-5 p-4 shell:p-6"
    >
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex flex-wrap items-baseline gap-1.5 text-base font-semibold tracking-tight text-foreground">
            <Link
              to={agentsCatalogProfilePath(profile.id)}
              data-testid="role-profile-link"
              className="rounded-sm font-normal text-muted-foreground no-underline transition-colors hover:text-[hsl(var(--current))] hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {profile.title}
            </Link>
            <span className="font-normal text-muted-foreground/50" aria-hidden>
              /
            </span>
            <span>{role.title}</span>
          </h2>
          {role.launch.includes("session") ? <SessionTag /> : null}
        </div>
        {purpose ? (
          <p className="text-sm text-muted-foreground">{purpose}</p>
        ) : null}
        <div className="flex items-center gap-1">
          <code className="break-all font-mono text-xs text-muted-foreground">
            {role.id}
          </code>
          <CopyTextButton
            text={role.id}
            label="Copy role id"
            testId="role-copy-id"
            className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
          />
        </div>
      </header>

      <section
        aria-label="Role summary"
        data-testid="role-summary-card"
        className="space-y-3 rounded-lg border border-border bg-secondary/20 px-4 py-3.5"
      >
        <p className="text-sm text-muted-foreground">
          {role.additionCount > 0 ? (
            <>
              <span className="font-medium text-foreground">
                {profile.title}
              </span>{" "}
              plus{" "}
              <span className="font-medium tabular-nums text-foreground">
                {formatAdditionCount(role.additionCount)}
              </span>
            </>
          ) : (
            <>
              Uses{" "}
              <span className="font-medium text-foreground">
                {profile.title}
              </span>{" "}
              as is
            </>
          )}
        </p>
        <AbilityPills
          abilities={role.abilities}
          addedAbilities={role.addedAbilities}
        />
      </section>

      <div className="space-y-6">
        <ProjectDocsGroup docs={role.extension.supportingDocs} />
        <InstructionsGroup
          roleBodyPath={roleBodyPath}
          addedEntries={role.extension.inject}
          inheritedEntries={profile.set.inject}
          profileTitle={profile.title}
        />
        {chipGroups.map((group) => (
          <LayeredRoleSection
            key={group.groupKey}
            title={group.title}
            groupKey={group.groupKey}
            profileTitle={profile.title}
            added={
              group.added.length > 0 ? (
                <CatalogChipList items={group.added} added />
              ) : null
            }
            inheritedCount={group.inherited.length}
            inherited={<CatalogChipList items={group.inherited} />}
          />
        ))}
      </div>
    </div>
  );
}
