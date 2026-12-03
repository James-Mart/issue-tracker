import { useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** Confirm-then-act dialog before resetting one model-mapping matrix to defaults. */
export function ModelMappingResetDialog({
  matrixTitle,
  open,
  pending,
  onOpenChange,
  onConfirm,
}: {
  matrixTitle: string;
  open: boolean;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="model-mapping-reset-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          confirmRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Reset {matrixTitle} to defaults?</DialogTitle>
          <DialogDescription>
            This restores the {matrixTitle} matrix to its defaults. Your edits
            to this matrix will be discarded.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            ref={confirmRef}
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={onConfirm}
            data-testid="model-mapping-reset-confirm"
          >
            {pending ? "Resetting…" : "Reset to defaults"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}