import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUpdateIssue } from "../api/mutations";
import { issuesKeys } from "../api/keys";

export type DerivedUnarchiveTarget = {
  rootId: string;
  sourceId: string;
};

/** Confirm-then-act dialog before unarchiving a derived work root. */
export function UnarchiveDerivedRootConfirmDialog({
  open,
  rootId,
  sourceId,
  confirming,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  rootId: string;
  sourceId: string;
  confirming?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="unarchive-derived-root-confirm-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          confirmRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Unarchive derived work root?</DialogTitle>
          <DialogDescription>
            Unarchiving <span className="font-mono text-foreground">{rootId}</span> will
            supersede <span className="font-mono text-foreground">{sourceId}</span> again.
            Later work on <span className="font-mono text-foreground">{sourceId}</span> is
            not carried over.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={confirming}
          >
            Cancel
          </Button>
          <Button
            ref={confirmRef}
            type="button"
            variant="primary"
            onClick={onConfirm}
            disabled={confirming}
            data-testid="unarchive-derived-root-confirm"
          >
            {confirming ? "Unarchiving…" : "Unarchive"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Confirmation flow for unarchiving a derived work root from the Work root stage. */
export function useUnarchiveDerivedRootConfirm(effortId: string) {
  const [target, setTarget] = useState<DerivedUnarchiveTarget | undefined>();
  const update = useUpdateIssue();
  const qc = useQueryClient();
  const close = useCallback(() => setTarget(undefined), []);

  const dialog = target ? (
    <UnarchiveDerivedRootConfirmDialog
      open
      rootId={target.rootId}
      sourceId={target.sourceId}
      confirming={update.isPending}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      onConfirm={() => {
        update.mutate(
          { id: target.rootId, patch: { archived: false } },
          {
            onSuccess: close,
            onError: () => {
              void qc.invalidateQueries({ queryKey: issuesKeys.detail(effortId) });
            },
          },
        );
      }}
    />
  ) : null;

  return { requestUnarchive: setTarget, dialog };
}
