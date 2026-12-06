import { useEffect, useId, useState } from "react";
import type { DecomposerSlot } from "@server/decomposer-slots";
import type { ProposedStackStory } from "@server/services/work-root-proposals";
import { ShellInlineFault } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { Rail, RailNode } from "@/components/ui/rail";
import { useIssuesQuery } from "../api/queries";
import {
  isProposalSlotLive,
  useApproveProposal,
  useRetryProposalSlot,
  useWorkRootProposalsQuery,
} from "../api/work-root-proposals";
import { issuesById } from "../lib/build-tree";
import type { LifecycleWait } from "../lib/effort-lifecycle";
import { issueRailNodeState } from "../lib/rail-state";
import { storyRailIndexes } from "../lib/tree-row-indexes";
import { DetailEyebrow } from "./detail-section";
import {
  approveButtonLabel,
  ApproveWhileShapingDialog,
  FailedProposalSlot,
  ProposalSlotToggle,
  resolveApproveConfirm,
  resolveShapeGateSlots,
  ShapingProposalSlot,
} from "./effort-shape-gate-slots";
import { IssueLink } from "./issue-link";
import { Markdown } from "./markdown";

/**
 * The work root whose shape gate is open: the one the human chose Review
 * shape on, for as long as the wait still offers it.
 */
export function useShapeGateReview(wait: LifecycleWait | undefined) {
  const [chosenRootId, setChosenRootId] = useState<string | undefined>();
  const gate = wait?.action?.destination;
  const openRootId =
    gate?.kind === "shape-gate" && gate.issueId === chosenRootId ? gate.issueId : undefined;
  return { openRootId, onReviewShape: setChosenRootId };
}

/** Shared 1s clock while at least one slot is live so elapsed times stay in sync. */
function useShapingClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function LoadingProposal() {
  return (
    <p role="status" className="font-mono text-[11px] text-muted-foreground">
      Loading proposal…
    </p>
  );
}

function LeftOut({ statement }: { statement: string }) {
  return (
    <div
      className="flex flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
      data-testid="shape-gate-left-out"
    >
      <span className="font-mono text-[11px] text-muted-foreground">Left out of this shape</span>
      <Markdown>{statement}</Markdown>
    </div>
  );
}

/** The stack, once the issue list holds every Story the work root already has. */
function ProposedStack({ stack }: { stack: ProposedStackStory[] }) {
  const list = useIssuesQuery("include");
  if (!list.data) return <LoadingProposal />;
  const byId = issuesById(list.data.issues);
  if (stack.some((story) => story.origin === "existing" && !byId.has(story.id))) {
    return <LoadingProposal />;
  }
  const indexes = storyRailIndexes(list.data.issues);
  const derived = list.data.derived;
  return (
    <Rail data-testid="shape-gate-stack">
      {stack.map((story) =>
        story.origin === "existing" ? (
          <RailNode
            key={story.id}
            state={issueRailNodeState(byId.get(story.id)!, derived[story.id], indexes)}
            edge="solid"
            portAlign="first-line"
            className="text-sm"
            data-testid={`shape-gate-existing-${story.id}`}
          >
            <IssueLink id={story.id} className="min-w-0 text-muted-foreground hover:underline">
              {story.title}
            </IssueLink>
          </RailNode>
        ) : (
          <RailNode
            key={story.id}
            state="ready"
            edge="solid"
            portAlign="first-line"
            label={story.title}
            className="flex-col items-stretch gap-1 text-sm"
            data-testid={`shape-gate-story-${story.id}`}
          >
            {story.copiedFrom !== undefined ? (
              <IssueLink
                id={story.copiedFrom}
                className="w-fit text-xs text-primary hover:underline"
              >
                Copied from {story.copiedFrom}
              </IssueLink>
            ) : null}
            {story.description ? <Markdown issueId={story.copiedFrom}>{story.description}</Markdown> : null}
          </RailNode>
        ),
      )}
    </Rail>
  );
}

/**
 * The open shape gate: a work root's proposal(s) as the read-only Story stack
 * Approve would create, with a side-by-side slot toggle when two proposals
 * exist, plus Refine, Approve, and Discard. On a phone the action bar stays
 * pinned while the stack scrolls.
 */
export function EffortShapeGate({
  effortId,
  rootId,
  onRefine,
  onDiscard,
}: {
  effortId: string;
  rootId: string;
  /** Open the decomposer conversation `sessionId` ready to type. */
  onRefine: (sessionId: string) => void;
  onDiscard: (rootId: string) => void;
}) {
  const proposals = useWorkRootProposalsQuery(rootId);
  const approve = useApproveProposal(effortId, rootId);
  const retry = useRetryProposalSlot(effortId, rootId);
  const [chosenSlot, setChosenSlot] = useState<DecomposerSlot | undefined>();
  const [confirmApproveSlot, setConfirmApproveSlot] = useState<DecomposerSlot | undefined>();
  const panelId = useId();

  const { activeSlots, isDual, visibleSlot, otherSlot, anySlotLive } = resolveShapeGateSlots(
    proposals.data?.slots,
    chosenSlot,
  );
  const now = useShapingClock(anySlotLive);
  const confirmPair = resolveApproveConfirm(activeSlots, confirmApproveSlot);

  const decomposerId = visibleSlot?.conversationId;
  const canApprove = visibleSlot?.state === "ready" && !approve.isPending;
  const approveLabel = approveButtonLabel(visibleSlot?.slot, isDual);

  const handleApproveClick = () => {
    if (!visibleSlot || visibleSlot.state !== "ready") return;
    if (isProposalSlotLive(otherSlot)) {
      setConfirmApproveSlot(visibleSlot.slot);
      return;
    }
    approve.mutate(visibleSlot.slot);
  };

  return (
    <section className="flex flex-col gap-3" data-testid="effort-shape-gate">
      <DetailEyebrow>Proposed Story stack</DetailEyebrow>
      {proposals.error ? (
        <ShellInlineFault
          message={proposals.error.message}
          hint="Reload the page or try again in a moment."
        />
      ) : null}
      {proposals.isPending ? <LoadingProposal /> : null}
      {isDual && visibleSlot ? (
        <ProposalSlotToggle
          slots={activeSlots}
          selectedSlot={visibleSlot.slot}
          now={now}
          panelId={panelId}
          onSelect={setChosenSlot}
        />
      ) : null}
      {visibleSlot ? (
        <div
          id={panelId}
          role={isDual ? "tabpanel" : undefined}
          aria-labelledby={isDual ? `shape-gate-tab-${visibleSlot.slot}` : undefined}
          className="flex flex-col gap-3"
        >
          {visibleSlot.state === "shaping" ? (
            <ShapingProposalSlot slot={visibleSlot} now={now} />
          ) : visibleSlot.state === "failed" ? (
            <FailedProposalSlot
              slot={visibleSlot}
              retrying={retry.isPending}
              onRetry={(conversationId) => retry.mutate(conversationId)}
            />
          ) : (
            <>
              {visibleSlot.proposal?.leftOut ? (
                <LeftOut statement={visibleSlot.proposal.leftOut} />
              ) : null}
              {visibleSlot.stack ? <ProposedStack stack={visibleSlot.stack} /> : null}
            </>
          )}
        </div>
      ) : null}
      <div
        className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 border-t border-border bg-background pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shell:static shell:border-t-0 shell:bg-transparent shell:p-0"
        data-testid="shape-gate-actions"
      >
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={decomposerId === undefined}
          data-testid="shape-gate-refine"
          onClick={decomposerId === undefined ? undefined : () => onRefine(decomposerId)}
        >
          Refine
        </Button>
        <Button
          type="button"
          size="sm"
          variant="primary"
          disabled={!canApprove}
          aria-busy={approve.isPending || undefined}
          data-testid="shape-gate-approve"
          onClick={handleApproveClick}
        >
          {approveLabel}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-testid="shape-gate-discard"
          onClick={() => onDiscard(rootId)}
        >
          Discard
        </Button>
      </div>
      {confirmPair ? (
        <ApproveWhileShapingDialog
          open
          approveLabel={confirmPair.approveLabel}
          otherDecomposer={confirmPair.otherDecomposer}
          approving={approve.isPending}
          onOpenChange={(open) => {
            if (!open) setConfirmApproveSlot(undefined);
          }}
          onConfirm={() => {
            approve.mutate(confirmPair.slot, {
              onSuccess: () => setConfirmApproveSlot(undefined),
            });
          }}
        />
      ) : null}
    </section>
  );
}
