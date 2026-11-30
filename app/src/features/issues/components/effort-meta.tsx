import type { ReactNode } from "react";
import { FIELD_LABELS } from "@server/fields";
import type { ExecutionGate, MergePolicy, ProjectLabel } from "@server/schemas";
import type { EffortDetail, EffortPatchBody } from "@server/services/efforts";
import { useUpdateEffort } from "../api/mutations";
import { useIssuesQuery } from "../api/queries";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";
import { planSettingVisibility } from "../lib/plan-setting-visibility";
import { CompactMetaBlock, CompactMetaDivider } from "./compact-meta";
import { EffortStakeholderField } from "./effort-stakeholder-field";
import { ExecutionGateControl } from "./execution-gate-control";
import { InlineField } from "./inline-field";
import { AssignmentLabelsField } from "./issue-assignment-labels-field";
import { BooleanSwitchField } from "./issue-boolean-patch-field";
import { inheritOptionLabel, trunkPlaceholder } from "./issue-root-merge-settings";
import { MergePolicySelect } from "./merge-policy-select";
import { MetaRow } from "./meta-row";

const ON_OFF = { on: "on", off: "off" };

type SaveEffort = (patch: EffortPatchBody) => Promise<void>;

function useSaveEffort(effortId: string): SaveEffort {
  const update = useUpdateEffort();
  return async (patch) => {
    await update.mutateAsync({ id: effortId, patch });
  };
}

function EffortMetaRow({ label, value }: { label: string; value: ReactNode }) {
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
    <div className="flex min-w-0 flex-col gap-1">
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

function EffortMergePolicyField({
  effort,
  inheritedPolicy,
  save,
}: {
  effort: EffortDetail;
  inheritedPolicy: MergePolicy | undefined;
  save: SaveEffort;
}) {
  const { error, saving, run } = useIssuePatchAction();
  const selected = effort.mergePolicy ?? "inherit";
  const onChange = (value: MergePolicy | "inherit") => {
    if (value === selected) return;
    void run(() => save({ mergePolicy: value === "inherit" ? null : value }));
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="w-full sm:max-w-[13rem]">
        <MergePolicySelect
          value={selected}
          inheritLabel={
            inheritedPolicy ? inheritOptionLabel(inheritedPolicy) : "Inherit"
          }
          disabled={saving}
          onChange={onChange}
        />
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

/** Text setting that saves on commit; a blank value clears it. */
function EffortOptionalTextField({
  value,
  emptyLabel,
  mono,
  onSave,
}: {
  value: string | null | undefined;
  emptyLabel: string;
  mono?: boolean;
  onSave: (next: string | null) => Promise<void>;
}) {
  const current = value ?? "";
  const monoClass = mono ? "font-mono text-[13px] tabular-nums" : undefined;
  return (
    <InlineField
      value={current}
      // The Effort detail has no record version; the field's own text is its version.
      issue={{ version: current }}
      emptyLabel={emptyLabel}
      placeholder={emptyLabel}
      displayClassName={monoClass}
      inputClassName={monoClass}
      onSave={async (next) => {
        const trimmed = next.trim();
        if (trimmed === current) return;
        await onSave(trimmed === "" ? null : trimmed);
      }}
    />
  );
}

function useEffortProject(projectId: string) {
  const { data } = useIssuesQuery();
  const project = data?.issues.find((issue) => issue.id === projectId);
  return project?.kind === "project" ? project : undefined;
}

/**
 * Effort settings: editable rows first, then the fixed rows planning writes
 * (hairline between them when both are present).
 */
export function EffortMeta({
  effort,
  catalog,
}: {
  effort: EffortDetail;
  catalog: ProjectLabel[];
}) {
  const save = useSaveEffort(effort.id);
  const project = useEffortProject(effort.partOf);
  const shown = planSettingVisibility({
    outOfBand: effort.outOfBand,
    decompositionGate: effort.decompositionGate,
  });
  const showFixed = effort.codeApprovalRequired === true;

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
              labels={ON_OFF}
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
        label={FIELD_LABELS.outOfBand}
        value={
          <BooleanSwitchField
            checked={effort.outOfBand}
            labels={ON_OFF}
            testId="effort-out-of-band"
            onSave={(next) => save({ outOfBand: next })}
          />
        }
      />
      <EffortMetaRow
        label="Merge base for new work roots"
        value={
          <div className="w-full sm:max-w-[13rem]">
            <EffortOptionalTextField
              value={effort.mergeBase}
              emptyLabel={
                project ? trunkPlaceholder(project.trunk) : "Project trunk"
              }
              mono
              onSave={(mergeBase) => save({ mergeBase })}
            />
          </div>
        }
      />
      <EffortMetaRow
        label="Merge policy for new work roots"
        value={
          <EffortMergePolicyField
            effort={effort}
            inheritedPolicy={project?.mergePolicy}
            save={save}
          />
        }
      />
      <EffortMetaRow
        label={FIELD_LABELS.labels}
        value={
          <AssignmentLabelsField
            labels={effort.labels}
            catalog={catalog}
            onSave={(labels) => save({ labels })}
          />
        }
      />
      <EffortMetaRow
        label={FIELD_LABELS.needsAttention}
        value={
          <BooleanSwitchField
            checked={effort.needsAttention}
            labels={ON_OFF}
            onSave={(next) =>
              save(
                next
                  ? { needsAttention: true }
                  : { needsAttention: false, attentionReason: null },
              )
            }
          />
        }
      />
      {effort.needsAttention ? (
        <EffortMetaRow
          label={FIELD_LABELS.attentionReason}
          value={
            <EffortOptionalTextField
              value={effort.attentionReason}
              emptyLabel="no reason"
              onSave={(attentionReason) => save({ attentionReason })}
            />
          }
        />
      ) : null}
      {showFixed ? (
        <>
          <CompactMetaDivider />
          <EffortMetaRow label={FIELD_LABELS.codeApprovalRequired} value="Yes" />
        </>
      ) : null}
    </CompactMetaBlock>
  );
}
