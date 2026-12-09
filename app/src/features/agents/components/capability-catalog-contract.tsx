import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { SETTINGS_HEADING_CLASS } from "@/features/issues/components/detail-section";
import type {
  CatalogProfile,
  CatalogRole,
} from "@server/services/capability-catalog";
import {
  instructionKindLabel,
  type InstructionKind,
} from "../lib/catalog-display";

const EMPTY_SETTING_SOURCES =
  "None. Host rules, project rules, and plugin skills do not load.";

interface ContractInjectRow {
  kind: InstructionKind;
  path: string;
}

export type CatalogContractTarget =
  | { kind: "profile"; profile: CatalogProfile }
  | { kind: "role"; role: CatalogRole; profile: CatalogProfile };

function ContractSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-border px-4 py-3">
      <h3 className={SETTINGS_HEADING_CLASS}>{title}</h3>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function None() {
  return <p className="text-sm text-muted-foreground">None</p>;
}

function NameList({ names }: { names: readonly string[] }) {
  if (names.length === 0) return <None />;
  return (
    <ul className="space-y-1">
      {names.map((name) => (
        <li key={name} className="font-mono text-sm text-foreground">
          {name}
        </li>
      ))}
    </ul>
  );
}

function InjectList({ rows }: { rows: readonly ContractInjectRow[] }) {
  if (rows.length === 0) return <None />;
  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <li key={`${row.kind}:${row.path}`} className="flex items-start gap-2">
          <Badge variant="secondary" className="shrink-0 font-mono">
            {instructionKindLabel(row.kind).toUpperCase()}
          </Badge>
          <span className="min-w-0 break-all font-mono text-xs text-foreground">
            {row.path}
          </span>
        </li>
      ))}
    </ul>
  );
}

function SettingSources({ sources }: { sources: readonly string[] }) {
  if (sources.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">{EMPTY_SETTING_SOURCES}</p>
    );
  }
  return <NameList names={sources} />;
}

function BuiltinList({ names }: { names: readonly string[] }) {
  if (names.length === 0) return <None />;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {names.map((name) => (
        <li key={name}>
          <Badge variant="secondary" className="font-mono font-normal">
            {name}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function partitionRoleEffective(role: CatalogRole): {
  inject: ContractInjectRow[];
  customTools: string[];
  builtins: string[];
  mcp: string[];
} {
  const inject: ContractInjectRow[] = [];
  const customTools: string[] = [];
  const builtins: string[] = [];
  const mcp: string[] = [];

  for (const entry of role.effective) {
    if (
      entry.kind === "rule" ||
      entry.kind === "skill" ||
      entry.kind === "roleBody"
    ) {
      inject.push({ kind: entry.kind, path: entry.value });
    } else if (entry.kind === "customTool") {
      customTools.push(entry.value);
    } else if (entry.kind === "builtin") {
      builtins.push(entry.value);
    } else if (entry.kind === "mcp") {
      mcp.push(entry.value);
    }
  }

  return { inject, customTools, builtins, mcp };
}

export function CapabilityCatalogContract({
  target,
}: {
  target: CatalogContractTarget;
}) {
  const fields =
    target.kind === "profile"
      ? {
          settingSources: target.profile.set.settingSources,
          inject: target.profile.set.inject,
          customTools: target.profile.set.customTools,
          builtins: target.profile.set.builtins,
          mcp: target.profile.set.mcp,
        }
      : {
          settingSources: target.profile.set.settingSources,
          ...partitionRoleEffective(target.role),
        };
  const description =
    target.kind === "profile"
      ? target.profile.description
      : target.role.description;

  return (
    <div data-testid="capability-catalog-contract">
      <header className="px-4 py-3">
        {target.kind === "role" ? (
          <>
            <h2 className="break-all font-mono text-sm font-medium text-foreground">
              {target.role.id}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Profile{" "}
              <span className="text-foreground">{target.profile.title}</span>
            </p>
          </>
        ) : (
          <h2 className="text-sm font-medium text-foreground">
            {target.profile.title}
          </h2>
        )}
        {description ? (
          <p className="mt-2 text-sm text-muted-foreground">{description}</p>
        ) : null}
      </header>
      <ContractSection title="Setting sources">
        <SettingSources sources={fields.settingSources} />
      </ContractSection>
      <ContractSection title="Inject">
        <InjectList rows={fields.inject} />
      </ContractSection>
      <ContractSection title="Custom tools">
        <NameList names={fields.customTools} />
      </ContractSection>
      <ContractSection title="Builtins">
        <BuiltinList names={fields.builtins} />
      </ContractSection>
      <ContractSection title="MCP">
        <NameList names={fields.mcp} />
      </ContractSection>
    </div>
  );
}
