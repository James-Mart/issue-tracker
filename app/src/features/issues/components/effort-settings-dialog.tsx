import { useEffect, useId, useRef, useState } from "react";
import { Settings } from "lucide-react";
import { FIELD_LABELS } from "@server/fields";
import type { EffortDetail, EffortPatchBody } from "@server/services/efforts";
import { useAgentModelsQuery } from "@/features/agents/api/queries";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogField,
  DialogFields,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";
import { useSaveEffort } from "../hooks/use-save-effort";
import type { LifecycleSettingsField } from "../lib/effort-lifecycle";
import { ArchiveToggleButton } from "./archive-issue-button";
import { StakeholderSelect } from "./stakeholder-select";

type SettingsDraft = {
  outOfBand: boolean;
  codeApprovalRequired: boolean;
  stakeholder: string | null;
};

function effortSettingsDraft(effort: EffortDetail): SettingsDraft {
  return {
    outOfBand: effort.outOfBand,
    codeApprovalRequired: effort.codeApprovalRequired === true,
    stakeholder: effort.stakeholder ?? null,
  };
}

/**
 * Fields this dialog saves. A live planner disables Stakeholder, and the
 * patch never retires that run.
 */
function settingsPatch(
  draft: SettingsDraft,
  baseline: SettingsDraft,
  stakeholderDisabled: boolean,
): EffortPatchBody {
  const patch: EffortPatchBody = {};
  if (draft.outOfBand !== baseline.outOfBand) patch.outOfBand = draft.outOfBand;
  if (draft.codeApprovalRequired !== baseline.codeApprovalRequired) {
    patch.codeApprovalRequired = draft.codeApprovalRequired;
  }
  if (!stakeholderDisabled && draft.stakeholder !== baseline.stakeholder) {
    patch.stakeholder = draft.stakeholder;
  }
  return patch;
}

function SettingsSwitch({
  id,
  label,
  checked,
  testId,
  disabled,
  onCheckedChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  testId: string;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id}>{label}</Label>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}

function EffortSettingsDialog({
  effort,
  disabled,
  open,
  onOpenChange,
}: {
  effort: EffortDetail;
  disabled: readonly LifecycleSettingsField[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const stakeholderDisabled = disabled.includes("Stakeholder");
  const save = useSaveEffort(effort.id);
  const { error, saving, run } = useIssuePatchAction();
  const models = useAgentModelsQuery();
  const baseId = useId();
  const outOfBandId = `${baseId}-out-of-band`;
  const codeApprovalId = `${baseId}-code-approval`;
  const stakeholderId = `${baseId}-stakeholder`;
  const [draft, setDraft] = useState<SettingsDraft>(() => effortSettingsDraft(effort));
  const effortRef = useRef(effort);
  effortRef.current = effort;

  // Reseed only as the dialog opens. A live effort update must not wipe the draft.
  useEffect(() => {
    if (open) setDraft(effortSettingsDraft(effortRef.current));
  }, [open, effort.id]);

  const saveDraft = () => {
    void run(async () => {
      const patch = settingsPatch(
        draft,
        effortSettingsDraft(effortRef.current),
        stakeholderDisabled,
      );
      if (Object.keys(patch).length > 0) await save(patch);
      onOpenChange(false);
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving && !next) return;
        onOpenChange(next);
      }}
    >
      <DialogContent data-testid="effort-settings-dialog">
        <DialogHeader>
          <DialogTitle>Effort settings</DialogTitle>
          <DialogDescription className="sr-only">
            Out of band, code approval, and who plans this effort.
          </DialogDescription>
        </DialogHeader>
        <DialogFields>
          <SettingsSwitch
            id={outOfBandId}
            label={FIELD_LABELS.outOfBand}
            checked={draft.outOfBand}
            testId="effort-settings-out-of-band"
            disabled={saving}
            onCheckedChange={(outOfBand) => setDraft((current) => ({ ...current, outOfBand }))}
          />
          <SettingsSwitch
            id={codeApprovalId}
            label={FIELD_LABELS.codeApprovalRequired}
            checked={draft.codeApprovalRequired}
            testId="effort-settings-code-approval"
            disabled={saving}
            onCheckedChange={(codeApprovalRequired) =>
              setDraft((current) => ({ ...current, codeApprovalRequired }))
            }
          />
          <DialogField>
            <Label htmlFor={stakeholderId}>{FIELD_LABELS.stakeholder}</Label>
            <StakeholderSelect
              id={stakeholderId}
              value={draft.stakeholder ?? undefined}
              models={models.data?.models ?? []}
              loading={models.isLoading}
              disabled={saving || stakeholderDisabled}
              onChange={(stakeholder) => setDraft((current) => ({ ...current, stakeholder }))}
            />
          </DialogField>
        </DialogFields>
        {/* The header shows Archive from the shell breakpoint up. */}
        <div className="border-t border-border pt-3 shell:hidden">
          <ArchiveToggleButton
            id={effort.id}
            archived={effort.archived}
            testId="effort-settings-archive"
            className="w-full"
          />
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            data-testid="effort-settings-cancel"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={saving}
            data-testid="effort-settings-save"
            onClick={saveDraft}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Header gear. Opens Effort settings; phone Archive lives in that dialog. */
export function EffortSettingsButton({
  effort,
  disabled,
}: {
  effort: EffortDetail;
  disabled: readonly LifecycleSettingsField[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="shrink-0 text-muted-foreground"
        title="Effort settings"
        aria-label="Effort settings"
        data-testid="effort-settings"
        onClick={() => setOpen(true)}
      >
        <Settings className="h-3.5 w-3.5" />
      </Button>
      <EffortSettingsDialog
        effort={effort}
        disabled={disabled}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
