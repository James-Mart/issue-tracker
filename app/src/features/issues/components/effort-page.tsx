import type { ProjectLabel } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { StateIcon } from "@/components/ui/rail";
import { useChannelSessionsQuery } from "../api/queries";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import {
  effortActivityState,
  effortHasLiveChannelRun,
} from "../lib/effort-detail";
import { ArchiveToggleButton } from "./archive-issue-button";
import { CopyTextButton } from "./copy-text-button";
import { EffortArtifactIcons } from "./effort-artifact-icons";
import { EffortCanonicalSpec } from "./effort-canonical-spec";
import { EffortChannels } from "./effort-channels";
import { EffortHeaderLabelRow } from "./effort-header-labels";
import { EffortMeta } from "./effort-meta";
import { EffortWorkTree } from "./effort-work-tree";

function EffortHeader({
  effort,
  sessions,
  catalog,
}: {
  effort: EffortDetail;
  sessions: readonly { activeRun: boolean }[];
  catalog: ProjectLabel[];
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
        <EffortHeaderLabelRow
          effortId={effort.id}
          labels={effort.labels}
          catalog={catalog}
          codeApprovalRequired={effort.codeApprovalRequired === true}
        />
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
      <EffortHeader
        effort={effort}
        sessions={liveSessions}
        catalog={catalog}
      />
      <EffortMeta effort={effort} />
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
