import type { ReactNode } from "react";
import { CHIP_UNSET, FIELD_LABELS, MERGE_POLICY_LABELS } from "@server/fields";
import type { ProjectLabel } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { useAgentModelsQuery } from "@/features/agents/api/queries";
import { StateIcon } from "@/components/ui/rail";
import { useChannelSessionsQuery } from "../api/queries";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import {
  effortActivityState,
  effortHasLiveChannelRun,
} from "../lib/effort-detail";
import { ideaExecutionGateOption } from "../lib/idea-execution-gate-options";
import { stakeholderDisplayName } from "../lib/planning-launch";
import { resolveAssignedLabels } from "../lib/project-labels";
import { ArchiveToggleButton } from "./archive-issue-button";
import { CompactMetaBlock } from "./compact-meta";
import { CopyTextButton } from "./copy-text-button";
import { EffortArtifactIcons } from "./effort-artifact-icons";
import { EffortCanonicalSpec } from "./effort-canonical-spec";
import { EffortChannels } from "./effort-channels";
import { EffortWorkTree } from "./effort-work-tree";
import { MetaRow } from "./meta-row";
import { ProjectLabelChip } from "./project-label-chip";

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
        <EffortArtifactIcons artifacts={effort.artifacts} className="mt-2" />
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

/** Effort detail: header, settings, canonical spec, work tree, and channels. */
export function EffortPage({
  effort,
  catalog,
  projectId,
  ideaUpload,
}: {
  effort: EffortDetail;
  catalog: ProjectLabel[];
  projectId: string;
  ideaUpload: UploadAttachmentMutation;
}) {
  const planning = useChannelSessionsQuery(effort.id, "planning");
  const decomposition = useChannelSessionsQuery(effort.id, "decomposition");
  const mockups = useChannelSessionsQuery(effort.id, "mockups");
  const hasSession = (planning.data?.length ?? 0) > 0;
  const showPlan = !effort.outline && !planning.isLoading && !hasSession;
  const liveSessions = [
    ...(planning.data ?? []),
    ...(decomposition.data ?? []),
    ...(mockups.data ?? []),
  ];

  return (
    <div className="flex flex-col gap-4" data-testid="effort-detail">
      <EffortHeader effort={effort} sessions={liveSessions} />
      <EffortMeta effort={effort} catalog={catalog} />
      <EffortCanonicalSpec
        effort={effort}
        ideaUpload={ideaUpload}
        showPlan={showPlan}
        channelsBusy={effortHasLiveChannelRun(liveSessions)}
      />
      {effort.artifacts.work ? <EffortWorkTree effort={effort} /> : null}
      <EffortChannels effort={effort} projectId={projectId} />
    </div>
  );
}
