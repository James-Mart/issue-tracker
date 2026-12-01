import type { EffortDetail } from "@server/services/efforts";
import { useAgentModelsQuery } from "@/features/agents/api/queries";
import { useUpdateEffort } from "../api/mutations";
import { useConfirmChannelLiveRun } from "../hooks/use-confirm-channel-live-run";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";
import { StakeholderSelect } from "./stakeholder-select";

/** The model that plans this Effort hands-off, or the human. */
export function EffortStakeholderField({ effort }: { effort: EffortDetail }) {
  const update = useUpdateEffort();
  const { error, saving, run } = useIssuePatchAction();
  const { data: modelsData, isLoading: modelsLoading } = useAgentModelsQuery();
  const {
    confirmIfLiveRun,
    cancelConfirm,
    awaitingConfirm,
    confirming,
    dialog,
  } = useConfirmChannelLiveRun(effort.id, "planning");

  const onChange = (value: string | null) => {
    if (value === (effort.stakeholder ?? null)) {
      cancelConfirm();
      return;
    }
    confirmIfLiveRun(() => {
      void run(async () => {
        await update.mutateAsync({
          id: effort.id,
          patch: { stakeholder: value },
        });
      });
    });
  };

  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-1">
      <StakeholderSelect
        value={effort.stakeholder}
        models={modelsData?.models ?? []}
        loading={modelsLoading}
        disabled={saving || awaitingConfirm || confirming}
        className="h-7 w-full min-w-0 gap-2 px-2.5 text-xs"
        onChange={onChange}
      />
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {dialog}
    </div>
  );
}
