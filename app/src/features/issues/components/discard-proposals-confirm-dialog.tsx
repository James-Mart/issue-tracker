import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useDiscardProposals } from "../api/work-root-proposals";

/** Confirm-then-act dialog before discarding shape proposals on a work root. */
export function DiscardProposalsConfirmDialog({
  open,
  rootId,
  confirming,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  rootId: string;
  confirming?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="discard-proposals-confirm-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          confirmRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Discard shaping?</DialogTitle>
          <DialogDescription>
            Clears pending shape proposals for{" "}
            <span className="font-mono text-foreground">{rootId}</span>, cancels and
            archives its decomposer runs, and archives the work root if decomposition
            created it.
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
            variant="destructive"
            onClick={onConfirm}
            disabled={confirming}
            data-testid="discard-proposals-confirm"
          >
            {confirming ? "Discarding…" : "Discard"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One confirmation for Discard from the Work root stage. */
export function useDiscardProposalsConfirm(effortId: string) {
  const [rootId, setRootId] = useState<string | undefined>();
  const discard = useDiscardProposals(effortId);
  const close = useCallback(() => setRootId(undefined), []);
  const dialog = rootId ? (
    <DiscardProposalsConfirmDialog
      open
      rootId={rootId}
      confirming={discard.isPending}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      onConfirm={() => {
        discard.mutate(rootId, { onSuccess: close });
      }}
    />
  ) : null;
  return { requestDiscard: setRootId, dialog };
}
