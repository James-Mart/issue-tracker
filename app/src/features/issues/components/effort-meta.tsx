import type { ReactNode } from "react";
import { FIELD_LABELS } from "@server/fields";
import type { ExecutionGate } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { useIssuesQuery } from "../api/queries";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";
import { useSaveEffort, type SaveEffort } from "../hooks/use-save-effort";
import { planSettingVisibility } from "../lib/plan-setting-visibility";
import { CompactMetaBlock } from "./compact-meta";
import {
  DELIVERY_SETTINGS_LABEL,
  EffortDeliverySettings,
} from "./effort-delivery-settings";
import { EffortStakeholderField } from "./effort-stakeholder-field";
import { ExecutionGateControl } from "./execution-gate-control";
import { BooleanSwitchField } from "./issue-boolean-patch-field";
import { MetaRow } from "./meta-row";

function EffortMetaRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <MetaRow
      label={label}
      value={value}
      className="items-center sm:grid-cols-[10.5rem_13rem]"
    />
  );
}

function EffortExecutionGateField({
  effort,
  save,
}: {
  effort: EffortDetail;
  save: SaveEffort;
}) {
  const { error, saving, run } = useIssuePatchAction();
  const onChange = (next: ExecutionGate) => {
    if (Object.is(next, effort.executionGate)) return;
    void run(() => save({ executionGate: next }));
  };
  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      <ExecutionGateControl
        id={`execution-gate-${effort.id}`}
        testId="effort-execution-gate"
        appearance="field"
        value={effort.executionGate}
        disabled={saving}
        onChange={onChange}
      />
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

function useEffortProject(projectId: string) {
  const { data } = useIssuesQuery();
  const project = data?.issues.find((issue) => issue.id === projectId);
  return project?.kind === "project" ? project : undefined;
}

/** Effort settings the operator edits on the detail page. */
export function EffortMeta({ effort }: { effort: EffortDetail }) {
  const save = useSaveEffort(effort.id);
  const project = useEffortProject(effort.partOf);
  // main until the issues list includes the parent project.
  const trunk = project?.trunk ?? "main";
  const shown = planSettingVisibility({
    outOfBand: effort.outOfBand,
    decompositionGate: effort.decompositionGate,
  });

  return (
    <CompactMetaBlock>
      <EffortMetaRow
        label={FIELD_LABELS.stakeholder}
        value={<EffortStakeholderField effort={effort} />}
      />
      {shown.decomposition ? (
        <EffortMetaRow
          label={FIELD_LABELS.decompositionGate}
          value={
            <BooleanSwitchField
              checked={effort.decompositionGate}
              label={FIELD_LABELS.decompositionGate}
              testId="effort-decomposition-gate"
              onSave={(next) => save({ decompositionGate: next })}
            />
          }
        />
      ) : null}
      {shown.execution ? (
        <EffortMetaRow
          label={FIELD_LABELS.executionGate}
          value={<EffortExecutionGateField effort={effort} save={save} />}
        />
      ) : null}
      <EffortMetaRow
        label={DELIVERY_SETTINGS_LABEL}
        value={
          <EffortDeliverySettings
            key={effort.id}
            effort={effort}
            trunk={trunk}
            inheritedPolicy={project?.mergePolicy}
          />
        }
      />
    </CompactMetaBlock>
  );
}
