import type { ReactNode } from "react";
import type { EffortDetail } from "@server/services/efforts";
import { useChannelSessionsQuery } from "../api/queries";
import type { LifecycleStage } from "../lib/effort-lifecycle";
import { STAGE_LABELS } from "../lib/effort-stage";
import { ChannelTranscriptPanel } from "./channel-transcript-panel";
import { DetailEyebrow } from "./detail-section";
import { EffortWorkTree } from "./effort-work-tree";

type StageBodyProps = {
  stage: LifecycleStage;
  /** The stage's buttons the strip does not already carry. */
  actions: ReactNode[];
};

/** Heading, reason, and the stage's actions. */
function StageBody({ stage, actions, children }: StageBodyProps & { children?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3" data-testid={`effort-${stage.stage}-panel`}>
      <DetailEyebrow>{STAGE_LABELS[stage.stage]}</DetailEyebrow>
      {stage.reason && stage.state !== "failed" ? (
        <p className="text-sm text-muted-foreground" data-testid="stage-reason">
          {stage.reason}
        </p>
      ) : null}
      {actions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
      {children}
    </section>
  );
}

function DecompositionChannel({ effort, projectId }: { effort: EffortDetail; projectId: string }) {
  const sessions = useChannelSessionsQuery(effort.id, "decomposition");
  const readyToDecompose =
    effort.outline !== undefined && effort.concludedAt !== undefined && !effort.outOfBand;
  if (!readyToDecompose && !sessions.data?.length) return null;
  return (
    <div className="flex min-h-0 flex-col has-[[data-testid=channel-transcript-panel]]:h-[min(40rem,70dvh)]">
      <ChannelTranscriptPanel
        issueId={effort.id}
        effort={effort}
        channel="decomposition"
        label="Decomposition"
        projectId={projectId}
      />
    </div>
  );
}

export function EffortWorkRootPanel({
  effort,
  projectId,
  ...body
}: StageBodyProps & { effort: EffortDetail; projectId: string }) {
  return (
    <StageBody {...body}>
      {effort.artifacts.work ? <EffortWorkTree effort={effort} /> : null}
      <DecompositionChannel effort={effort} projectId={projectId} />
    </StageBody>
  );
}

export function EffortCodeReviewPanel(body: StageBodyProps) {
  return <StageBody {...body} />;
}
