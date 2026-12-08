import { useId, useState, type FormEvent } from "react";
import { PinSelect } from "@/components/pin-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogField,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { availablePins } from "@/lib/model-pins";
import { cn } from "@/lib/utils/cn";
import type { ReferenceCounts } from "@server/services/model-references";
import {
  useDeleteModelPin,
  type DeleteModelPinInput,
} from "../api/mutations";
import {
  useModelPinReferencesQuery,
  useModelPinsQuery,
} from "../api/queries";
import { REFERENCE_KINDS, totalReferenceCount } from "../lib/pin-references";
import { useDialogMutationGuard } from "../lib/use-dialog-mutation-guard";

function ReferenceCountsList({ counts }: { counts: ReferenceCounts }) {
  return (
    <dl
      data-testid="model-pin-delete-references"
      className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-md border border-border bg-background px-4 py-3"
    >
      {REFERENCE_KINDS.map(({ key, label }) => {
        const count = counts[key];
        return (
          <div key={key} className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd
              data-testid={`model-pin-delete-ref-${key}`}
              className={cn(
                "text-sm font-semibold tabular-nums",
                count > 0 ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {count}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function PinDeleteBody({
  pinId,
  pending,
  error,
  onClearError,
  onCancel,
  onConfirm,
}: {
  pinId: string;
  pending: boolean;
  error: Error | null;
  onClearError: () => void;
  onCancel: () => void;
  onConfirm: (input: DeleteModelPinInput) => void;
}) {
  const replacementControlId = useId();
  const pinsQuery = useModelPinsQuery();
  const referencesQuery = useModelPinReferencesQuery(pinId);
  const [replacement, setReplacement] = useState("");

  const hasReplacementOptions =
    pinsQuery.data !== undefined &&
    availablePins(pinsQuery.data, pinId).length > 0;

  const references = referencesQuery.data;
  const isReferenced =
    references !== undefined && totalReferenceCount(references) > 0;
  const canConfirm =
    references !== undefined &&
    !pending &&
    (!isReferenced || replacement !== "");

  const description = referencesQuery.isPending
    ? "Checking stored references…"
    : referencesQuery.isError
      ? "Could not check references for this pin."
      : isReferenced
        ? "This pin is still referenced. Choose an available replacement; every reference will be rewritten."
        : "This settings pin has no stored references and will be removed.";

  const handleReplacementChange = (nextId: string) => {
    setReplacement(nextId);
    if (error) onClearError();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canConfirm) return;
    onConfirm(isReferenced ? { id: pinId, replacement } : { id: pinId });
  };

  return (
    <DialogContent
      data-testid="model-pin-delete-dialog"
      className="w-[calc(100%-2rem)] max-w-lg"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle className="break-all leading-snug">
            Delete pin <span className="font-mono">{pinId}</span>?
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {referencesQuery.isError ? (
          <p
            role="alert"
            data-testid="model-pin-delete-references-error"
            className="text-sm text-destructive"
          >
            {referencesQuery.error.message}
          </p>
        ) : null}

        {isReferenced ? (
          <div className="flex flex-col gap-4">
            <ReferenceCountsList counts={references} />
            <DialogField>
              <Label htmlFor={replacementControlId}>Replacement pin</Label>
              <PinSelect
                id={replacementControlId}
                value={replacement}
                onChange={handleReplacementChange}
                excludePinId={pinId}
                disabled={pending || !hasReplacementOptions}
                placeholder="Select a replacement pin"
                data-testid="model-pin-delete-replacement"
              />
              {!hasReplacementOptions ? (
                <p className="text-xs text-muted-foreground">
                  No other available pins. Fix or create another pin before
                  deleting this one.
                </p>
              ) : null}
            </DialogField>
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            data-testid="model-pin-delete-submit-error"
            className="text-sm text-destructive"
          >
            {error.message}
          </p>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </Button>
          {referencesQuery.isError ? (
            <Button
              type="button"
              variant="outline"
              disabled={referencesQuery.isFetching}
              onClick={() => {
                void referencesQuery.refetch();
              }}
            >
              Retry
            </Button>
          ) : (
            <Button
              type="submit"
              variant="destructive"
              disabled={!canConfirm}
              aria-busy={pending || undefined}
              data-testid="model-pin-delete-confirm"
            >
              {pending
                ? "Deleting…"
                : isReferenced
                  ? "Delete and rewrite references"
                  : "Delete pin"}
            </Button>
          )}
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/**
 * Confirm deletion of a settings pin. Inspects references first; referenced
 * pins require an available replacement before deleting and rewriting them.
 */
export function ModelPinDeleteDialog({
  pinId,
  onClose,
}: {
  pinId: string | null;
  onClose: () => void;
}) {
  const deletePin = useDeleteModelPin();
  const open = pinId !== null;
  const handleOpenChange = useDialogMutationGuard(
    open,
    deletePin.isPending,
    deletePin.reset,
    onClose,
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {pinId !== null ? (
        <PinDeleteBody
          key={pinId}
          pinId={pinId}
          pending={deletePin.isPending}
          error={deletePin.error}
          onClearError={deletePin.reset}
          onCancel={() => handleOpenChange(false)}
          onConfirm={(input) => deletePin.mutate(input, { onSuccess: onClose })}
        />
      ) : null}
    </Dialog>
  );
}
