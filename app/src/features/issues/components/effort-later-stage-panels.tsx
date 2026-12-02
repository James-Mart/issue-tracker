import type { ReactNode } from "react";
import type { LifecycleStage } from "../lib/effort-lifecycle";
import { STAGE_LABELS } from "../lib/effort-stage";
import { DetailEyebrow } from "./detail-section";

export type StageBodyProps = {
  stage: LifecycleStage;
  /** The stage's buttons the strip does not already carry. */
  actions: ReactNode[];
};

/** Heading with its settings button, reason, and the stage's actions. */
export function StageBody({
  stage,
  actions,
  settings,
  children,
}: StageBodyProps & { settings?: ReactNode; children?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3" data-testid={`effort-${stage.stage}-panel`}>
      <div className="flex flex-wrap items-center gap-3">
        <DetailEyebrow>{STAGE_LABELS[stage.stage]}</DetailEyebrow>
        {settings}
      </div>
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

export function EffortCodeReviewPanel(body: StageBodyProps) {
  return <StageBody {...body} />;
}
