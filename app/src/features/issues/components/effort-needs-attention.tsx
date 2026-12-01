import { useRef, useState } from "react";
import { AlertTriangle, MoreHorizontal, X } from "lucide-react";
import { FIELD_LABELS } from "@server/fields";
import type { EffortDetail } from "@server/services/efforts";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";
import { useSaveEffort } from "../hooks/use-save-effort";
import {
  needsAttentionPatch,
  storedAttentionReason,
} from "../lib/needs-attention-patch";

type EffortAttention = Pick<
  EffortDetail,
  "id" | "needsAttention" | "attentionReason"
>;

function NeedsAttentionDialog({
  effortId,
  open,
  reason,
  onReasonChange,
  onOpenChange,
}: {
  effortId: string;
  open: boolean;
  reason: string;
  onReasonChange: (reason: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const save = useSaveEffort(effortId);
  const { error, saving, run } = useIssuePatchAction();
  const reasonId = `effort-needs-attention-reason-${effortId}`;

  const saveReason = () => {
    void run(async () => {
      await save({
        needsAttention: true,
        attentionReason: storedAttentionReason(reason),
      });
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
      <DialogContent data-testid="effort-needs-attention-dialog">
        <DialogHeader>
          <DialogTitle>{FIELD_LABELS.needsAttention}</DialogTitle>
          <DialogDescription>
            Leave the reason blank to flag this Effort without one.
          </DialogDescription>
        </DialogHeader>
        <DialogFields>
          <DialogField>
            <Label htmlFor={reasonId}>{FIELD_LABELS.attentionReason}</Label>
            <Textarea
              id={reasonId}
              value={reason}
              autoFocus
              disabled={saving}
              data-testid="effort-needs-attention-reason"
              onChange={(event) => onReasonChange(event.target.value)}
            />
          </DialogField>
        </DialogFields>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button
            type="button"
            disabled={saving}
            data-testid="effort-needs-attention-cancel"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={saving}
            data-testid="effort-needs-attention-save"
            onClick={saveReason}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Title-row overflow. Its Needs attention action stages a reason before saving. */
export function EffortHeaderOverflowMenu({
  effort,
}: {
  effort: EffortAttention;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  // The menu's dismiss closes a dialog that opens in the same select turn.
  const stageAfterMenuCloses = useRef(false);

  const stageNeedsAttention = () => {
    setReason(effort.needsAttention ? (effort.attentionReason ?? "") : "");
    setOpen(true);
  };

  return (
    <>
      <DropdownMenu
        onOpenChange={(next) => {
          if (next || !stageAfterMenuCloses.current) return;
          stageAfterMenuCloses.current = false;
          stageNeedsAttention();
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="shrink-0 text-muted-foreground"
            title="Effort actions"
            aria-label="Effort actions"
            data-testid="effort-header-overflow"
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            data-testid="effort-needs-attention-action"
            onSelect={() => {
              stageAfterMenuCloses.current = true;
            }}
          >
            {FIELD_LABELS.needsAttention}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <NeedsAttentionDialog
        effortId={effort.id}
        open={open}
        reason={reason}
        onReasonChange={setReason}
        onOpenChange={setOpen}
      />
    </>
  );
}

/** Warning banner under the header while the Effort is flagged. */
export function EffortNeedsAttentionBanner({
  effort,
}: {
  effort: EffortAttention;
}) {
  if (!effort.needsAttention) return null;
  return <NeedsAttentionBanner effort={effort} />;
}

function NeedsAttentionBanner({ effort }: { effort: EffortAttention }) {
  const save = useSaveEffort(effort.id);
  const { error, saving, run } = useIssuePatchAction();

  const dismiss = () => {
    void run(() => save(needsAttentionPatch(false)));
  };

  return (
    <div className="flex w-full flex-col gap-1">
      <div
        data-testid="effort-needs-attention-banner"
        role="status"
        className="flex w-full items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm [color:hsl(var(--warning))]"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">
          {storedAttentionReason(effort.attentionReason ?? "") ??
            FIELD_LABELS.needsAttention}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0 text-current hover:bg-warning/20"
          title="Dismiss"
          aria-label="Dismiss needs attention"
          data-testid="effort-needs-attention-dismiss"
          disabled={saving}
          onClick={dismiss}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
