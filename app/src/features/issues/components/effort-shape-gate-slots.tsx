import { useId, useRef, type KeyboardEvent } from "react";
import type { DecomposerSlot } from "@server/decomposer-slots";
import type { LastTurn } from "@server/schemas";
import type { ProposalSlotStackView } from "@server/services/work-root-proposals";
import { StoredModelIdLabel } from "@/components/stored-model-id-label";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { labelStoredModelId } from "@/lib/model-pins";
import { cn } from "@/lib/utils/cn";
import { isProposalSlotLive } from "../api/work-root-proposals";
import { formatElapsedCompact } from "../lib/format-relative-updated-at";
import { StageRunningCard } from "./effort-stage-strip";

const SLOT_LABELS: Record<DecomposerSlot, string> = {
  primary: "Primary",
  secondary: "Secondary",
};

export function approveButtonLabel(slot: DecomposerSlot | undefined, dual: boolean): string {
  return dual && slot !== undefined ? `Approve ${slot}` : "Approve";
}

function slotLabelText(slot: ProposalSlotStackView): string | undefined {
  return slot.model ? labelStoredModelId(slot.model) : undefined;
}

function otherDecomposerName(
  other: ProposalSlotStackView,
  selected: ProposalSlotStackView,
): string {
  const otherModel = slotLabelText(other);
  if (!otherModel) return other.slot;
  const selectedModel = slotLabelText(selected);
  return otherModel === selectedModel ? `${other.slot} (${otherModel})` : otherModel;
}

function slotFailureReason(lastTurn: LastTurn | undefined): string {
  if (lastTurn?.reason) return lastTurn.reason;
  if (lastTurn?.end === "cancelled") return "Decomposer run was cancelled.";
  if (lastTurn?.end === "agent") return "Decomposer stopped without saving a proposal.";
  // Stored failed turns omit `reason` when the run ended without a message.
  return "Decomposer failed.";
}

export interface ResolvedShapeGateSlots {
  activeSlots: ProposalSlotStackView[];
  isDual: boolean;
  visibleSlot: ProposalSlotStackView | undefined;
  otherSlot: ProposalSlotStackView | undefined;
  anySlotLive: boolean;
}

/** Derive active slots, default/selected visible slot, sibling slot, and live-slot clock state. */
export function resolveShapeGateSlots(
  slots: readonly ProposalSlotStackView[] | undefined,
  chosenSlot: DecomposerSlot | undefined,
): ResolvedShapeGateSlots {
  const activeSlots = (slots ?? []).filter((slot) => slot.state !== "empty");
  const isDual = activeSlots.length > 1;
  const defaultSlot = activeSlots.find((slot) => slot.state === "ready") ?? activeSlots[0];
  const visibleSlot =
    (chosenSlot ? activeSlots.find((slot) => slot.slot === chosenSlot) : undefined) ??
    defaultSlot;
  const otherSlot =
    isDual && visibleSlot
      ? activeSlots.find((slot) => slot.slot !== visibleSlot.slot)
      : undefined;
  const anySlotLive = activeSlots.some(isProposalSlotLive);
  return { activeSlots, isDual, visibleSlot, otherSlot, anySlotLive };
}

export interface ApproveConfirmPair {
  slot: DecomposerSlot;
  approveLabel: string;
  otherDecomposer: string;
}

/** Resolve the approve-while-shaping confirmation copy for a pending `confirmSlot`. */
export function resolveApproveConfirm(
  activeSlots: readonly ProposalSlotStackView[],
  confirmSlot: DecomposerSlot | undefined,
): ApproveConfirmPair | undefined {
  if (confirmSlot === undefined) return undefined;
  const target = activeSlots.find((slot) => slot.slot === confirmSlot);
  const other = target ? activeSlots.find((slot) => slot.slot !== target.slot) : undefined;
  if (!target || !other) return undefined;
  return {
    slot: target.slot,
    approveLabel: approveButtonLabel(target.slot, true),
    otherDecomposer: otherDecomposerName(other, target),
  };
}

function SlotStatusLine({
  slot,
  now,
}: {
  slot: ProposalSlotStackView;
  now: number;
}) {
  if (slot.state === "shaping") {
    const elapsed = slot.running ? formatElapsedCompact(slot.running.startedAt, now) : "";
    return (
      <span className="font-mono text-[11px] tabular-nums [color:hsl(var(--current))]">
        Shaping{elapsed ? ` · ${elapsed}` : ""}
      </span>
    );
  }
  if (slot.state === "failed") {
    return (
      <span className="font-mono text-[11px] tabular-nums text-destructive">Failed</span>
    );
  }
  return (
    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">Ready</span>
  );
}

export function ProposalSlotToggle({
  slots,
  selectedSlot,
  now,
  panelId,
  onSelect,
}: {
  slots: readonly ProposalSlotStackView[];
  selectedSlot: DecomposerSlot;
  now: number;
  panelId: string;
  onSelect: (slot: DecomposerSlot) => void;
}) {
  const labelId = useId();
  const tabRefs = useRef<Partial<Record<DecomposerSlot, HTMLButtonElement | null>>>({});

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = slots.findIndex((slot) => slot.slot === selectedSlot);
    if (index === -1) return;
    let nextIndex: number | undefined;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % slots.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + slots.length) % slots.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = slots.length - 1;
    if (nextIndex === undefined) return;
    event.preventDefault();
    const nextSlot = slots[nextIndex].slot;
    onSelect(nextSlot);
    tabRefs.current[nextSlot]?.focus();
  };

  return (
    <div className="flex flex-col gap-1.5 shell:flex-row shell:items-center shell:gap-3">
      <span id={labelId} className="shrink-0 font-mono text-[11px] text-muted-foreground">
        Proposal
      </span>
      <div
        role="tablist"
        aria-labelledby={labelId}
        onKeyDown={onKeyDown}
        className="grid w-full grid-cols-2 rounded-lg border border-border bg-background p-0.5 shell:inline-grid shell:w-auto"
        data-testid="shape-gate-slot-toggle"
      >
        {slots.map((slot) => {
          const selected = slot.slot === selectedSlot;
          return (
            <button
              key={slot.slot}
              ref={(el) => {
                tabRefs.current[slot.slot] = el;
              }}
              type="button"
              role="tab"
              id={`shape-gate-tab-${slot.slot}`}
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              data-testid={`shape-gate-slot-${slot.slot}`}
              data-state={slot.state}
              onClick={() => onSelect(slot.slot)}
              className={cn(
                "flex min-w-0 flex-col items-start gap-0.5 rounded-md px-3 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="flex max-w-full flex-wrap items-baseline gap-x-1 text-xs font-medium leading-tight">
                <span>{SLOT_LABELS[slot.slot]}</span>
                {slot.model ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <StoredModelIdLabel id={slot.model} />
                  </>
                ) : null}
              </span>
              <SlotStatusLine slot={slot} now={now} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ShapingProposalSlot({
  slot,
  now,
}: {
  slot: ProposalSlotStackView;
  now: number;
}) {
  if (!slot.running) {
    return (
      <p
        role="status"
        className="font-mono text-[11px] [color:hsl(var(--current))]"
        data-testid="shape-gate-shaping"
      >
        Shaping…
      </p>
    );
  }
  return (
    <StageRunningCard
      running={slot.running}
      statusLabel="shaping"
      now={now}
      testId="shape-gate-shaping"
    />
  );
}

export function FailedProposalSlot({
  slot,
  retrying,
  onRetry,
}: {
  slot: ProposalSlotStackView;
  retrying: boolean;
  onRetry: (conversationId: string) => void;
}) {
  const reason = slotFailureReason(slot.lastTurn);
  const conversationId = slot.conversationId;
  return (
    <div
      className="flex flex-col items-start gap-3 rounded-lg border border-border bg-card px-3 py-3 text-sm"
      data-testid="shape-gate-failed"
    >
      <p className="min-w-0 break-words text-sm text-foreground">{reason}</p>
      {conversationId !== undefined ? (
        <Button
          type="button"
          size="sm"
          variant="primary"
          disabled={retrying}
          aria-busy={retrying || undefined}
          data-testid="shape-gate-retry"
          onClick={() => onRetry(conversationId)}
        >
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function ApproveWhileShapingDialog({
  open,
  approveLabel,
  otherDecomposer,
  approving,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  approveLabel: string;
  otherDecomposer: string;
  approving: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="shape-gate-approve-confirm-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          confirmRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Approve this proposal?</DialogTitle>
          <DialogDescription>
            Approving cancels the {otherDecomposer} decomposer that is still shaping and
            drops its proposal.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={approving}
          >
            Cancel
          </Button>
          <Button
            ref={confirmRef}
            type="button"
            variant="primary"
            onClick={onConfirm}
            disabled={approving}
            aria-busy={approving || undefined}
            data-testid="shape-gate-approve-confirm"
          >
            {approving ? "Approving…" : approveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
