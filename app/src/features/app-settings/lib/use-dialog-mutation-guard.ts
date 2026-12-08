import { useEffect } from "react";

/** Reset a dialog's mutation state when closed and block dismissal while pending. */
export function useDialogMutationGuard(
  open: boolean,
  isPending: boolean,
  reset: () => void,
  onClose: () => void,
): (nextOpen: boolean) => void {
  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  return (nextOpen: boolean) => {
    if (!nextOpen && !isPending) onClose();
  };
}
