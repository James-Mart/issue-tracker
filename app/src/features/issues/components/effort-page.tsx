import { useState, type ReactNode } from "react";
import { Hammer, Lightbulb, ListTree, Shield, type LucideIcon } from "lucide-react";
import { CHIP_UNSET, FIELD_LABELS, MERGE_POLICY_LABELS } from "@server/fields";
import type { ProjectLabel } from "@server/schemas";
import type { EffortArtifacts, EffortDetail } from "@server/services/efforts";
import { useAgentModelsQuery } from "@/features/agents/api/queries";
import { Button } from "@/components/ui/button";
import { StateIcon } from "@/components/ui/rail";
import { cn } from "@/lib/utils/cn";
import { useStartEffortPlanningSession } from "../api/mutations";
import { useChannelSessionsQuery } from "../api/queries";
import { effortActivityState, effortArtifactPhrase } from "../lib/effort-detail";
import { ideaExecutionGateOption } from "../lib/idea-execution-gate-options";
import { stakeholderDisplayName } from "../lib/planning-launch";
import { resolveAssignedLabels } from "../lib/project-labels";
import { ArchiveToggleButton } from "./archive-issue-button";
import { CompactMetaBlock } from "./compact-meta";
import { CopyTextButton } from "./copy-text-button";
import { DetailEyebrow } from "./detail-section";
import { Markdown } from "./markdown";
import { MetaRow } from "./meta-row";
import { ProjectLabelChip } from "./project-label-chip";

const ARTIFACTS: readonly {
  key: keyof EffortArtifacts;
  label: "idea" | "outline" | "work" | "code review";
  icon: LucideIcon;
}[] = [
  { key: "idea", label: "idea", icon: Lightbulb },
  { key: "outline", label: "outline", icon: ListTree },
  { key: "work", label: "work", icon: Hammer },
  { key: "codeReview", label: "code review", icon: Shield },
];

function EffortArtifactIcons({ artifacts }: { artifacts: EffortArtifacts }) {
  const [open, setOpen] = useState<keyof EffortArtifacts | null>(null);
  const shown = ARTIFACTS.find((artifact) => artifact.key === open);

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {ARTIFACTS.map((artifact) => {
        const present = artifacts[artifact.key];
        const phrase = effortArtifactPhrase(artifact.label, present);
        const Icon = artifact.icon;
        return (
          <Button
            key={artifact.key}
            type="button"
            variant="outline"
            size="icon-sm"
            aria-pressed={open === artifact.key}
            aria-label={phrase}
            title={phrase}
            data-testid={`effort-artifact-${artifact.key}`}
            data-present={present ? "true" : "false"}
            className={cn(!present && "opacity-40")}
            onClick={() =>
              setOpen((current) => (current === artifact.key ? null : artifact.key))
            }
          >
            <Icon />
          </Button>
        );
      })}
      {shown ? (
        <p
          className="text-xs text-muted-foreground"
          data-testid="effort-artifact-phrase"
          aria-hidden="true"
        >
          {effortArtifactPhrase(shown.label, artifacts[shown.key])}
        </p>
      ) : null}
    </div>
  );
}

function EffortHeader({
  effort,
  sessions,
}: {
  effort: EffortDetail;
  sessions: readonly { activeRun: boolean }[];
}) {
  const state = effortActivityState(effort, sessions);
  return (
    <header
      className="flex items-start justify-between gap-4"
      data-testid="effort-detail-header"
      data-archived={effort.archived ? "true" : "false"}
    >
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <StateIcon state={state} live={state === "in-flight"} />
          <h1 className="min-w-0 break-words text-xl font-semibold tracking-tight text-foreground">
            {effort.title}
          </h1>
        </div>
        <span className="mt-0.5 inline-flex items-center gap-0.5">
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {effort.id}
          </span>
          <CopyTextButton
            text={effort.id}
            label="Copy id"
            className="shrink-0 text-muted-foreground"
          />
        </span>
        <EffortArtifactIcons artifacts={effort.artifacts} />
      </div>
      <ArchiveToggleButton
        id={effort.id}
        archived={effort.archived}
        testId="effort-archive"
        className="shrink-0"
      />
    </header>
  );
}

function EffortStakeholder({ slug }: { slug: string | undefined }) {
  const { data } = useAgentModelsQuery();
  return <>{stakeholderDisplayName(slug, data?.models ?? [])}</>;
}

function EffortLabels({
  ids,
  catalog,
}: {
  ids: string[] | undefined;
  catalog: ProjectLabel[];
}) {
  if (!ids?.length) return <>{CHIP_UNSET}</>;
  const resolved = new Map(
    resolveAssignedLabels(ids, catalog).map((label) => [label.id, label]),
  );
  return (
    <span className="flex flex-wrap items-center gap-1">
      {ids.map((id) => {
        const label = resolved.get(id);
        return label ? (
          <ProjectLabelChip key={id} label={label} />
        ) : (
          <span key={id} className="font-mono text-xs text-muted-foreground">
            {id}
          </span>
        );
      })}
    </span>
  );
}

function EffortMetaRow({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  // These labels name defaults for new work roots, so the column is wider
  // than the shared 9rem meta row.
  return (
    <MetaRow
      label={label}
      value={value}
      className="sm:grid-cols-[16rem_minmax(0,1fr)]"
    />
  );
}

function EffortMeta({
  effort,
  catalog,
}: {
  effort: EffortDetail;
  catalog: ProjectLabel[];
}) {
  return (
    <CompactMetaBlock>
      <EffortMetaRow
        label={FIELD_LABELS.decompositionGate}
        value={effort.decompositionGate ? "On" : "Off"}
      />
      <EffortMetaRow
        label={FIELD_LABELS.executionGate}
        value={ideaExecutionGateOption(effort.executionGate).label}
      />
      <EffortMetaRow
        label={FIELD_LABELS.codeApprovalRequired}
        value={effort.codeApprovalRequired === true ? "Yes" : "No"}
      />
      <EffortMetaRow
        label={FIELD_LABELS.outOfBand}
        value={effort.outOfBand ? "Yes" : "No"}
      />
      <EffortMetaRow
        label="Merge base for new work roots"
        value={
          <span className="font-mono text-xs">{effort.mergeBase ?? CHIP_UNSET}</span>
        }
      />
      <EffortMetaRow
        label="Merge policy for new work roots"
        value={
          effort.mergePolicy ? MERGE_POLICY_LABELS[effort.mergePolicy] : CHIP_UNSET
        }
      />
      <EffortMetaRow
        label={FIELD_LABELS.stakeholder}
        value={<EffortStakeholder slug={effort.stakeholder} />}
      />
      <EffortMetaRow
        label={FIELD_LABELS.labels}
        value={<EffortLabels ids={effort.labels} catalog={catalog} />}
      />
      {effort.needsAttention ? (
        <EffortMetaRow
          label={FIELD_LABELS.needsAttention}
          value={effort.attentionReason?.trim() || "Yes"}
        />
      ) : null}
    </CompactMetaBlock>
  );
}

function EffortPlanButton({ effortId }: { effortId: string }) {
  const start = useStartEffortPlanningSession(effortId);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="w-fit"
      disabled={start.isPending}
      aria-busy={start.isPending || undefined}
      data-testid="effort-plan"
      onClick={() => start.mutate()}
    >
      {start.isPending ? "Starting…" : "Plan"}
    </Button>
  );
}

/** Idea-only Effort: header, settings, and the idea as the canonical spec. */
export function EffortPage({
  effort,
  catalog,
}: {
  effort: EffortDetail;
  catalog: ProjectLabel[];
}) {
  const sessions = useChannelSessionsQuery(effort.id, "planning");
  const hasSession = (sessions.data?.length ?? 0) > 0;
  const showPlan = !sessions.isLoading && !hasSession;

  return (
    <div className="flex flex-col gap-4" data-testid="effort-detail">
      <EffortHeader effort={effort} sessions={sessions.data ?? []} />
      <EffortMeta effort={effort} catalog={catalog} />
      <section className="flex flex-col gap-3" data-testid="effort-canonical-spec">
        <DetailEyebrow>Canonical spec</DetailEyebrow>
        {effort.ideaText.trim() ? (
          <Markdown issueId={effort.id}>{effort.ideaText}</Markdown>
        ) : sessions.isLoading ? null : (
          <p className="text-sm text-muted-foreground">
            {showPlan
              ? "No idea text yet. Plan starts a session that grills this idea."
              : "No idea text yet. A planning session is already open."}
          </p>
        )}
        {showPlan ? <EffortPlanButton effortId={effort.id} /> : null}
      </section>
    </div>
  );
}
