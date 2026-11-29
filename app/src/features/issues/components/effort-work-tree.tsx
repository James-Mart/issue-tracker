import { Fragment } from "react";
import { Link, useLocation } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { CHIP_UNSET, MERGE_POLICY_LABELS } from "@server/fields";
import type { DerivedState, IssueRecord } from "@server/schemas";
import { taskHeadCommit } from "@server/services/commit-sha";
import type { EffortDetail } from "@server/services/efforts";
import { ShellInlineFault } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Rail, RailNode } from "@/components/ui/rail";
import { cn } from "@/lib/utils/cn";
import { usePlaceEffortWork } from "../api/effort-placement";
import { useIssuesQuery, useProjectPullRequestsQuery } from "../api/queries";
import { buildTree, type IssueNode } from "../lib/build-tree";
import {
  redecomposeRootId,
  rootCanUpdate,
  rootsOfEffort,
} from "../lib/effort-work";
import {
  type IssueBackLocationState,
  issueBackNavigateState,
} from "../lib/issue-back";
import { issuePath } from "../lib/links";
import { issueRailNodeState } from "../lib/rail-state";
import { useRowPrData, RowPrStoreProvider } from "../lib/row-pr-store";
import { buildTreeRowIndexes, type TreeRowIndexes } from "../lib/tree-row-indexes";
import { StoryAxisChips } from "./axis-chips";
import { DetailEyebrow, SETTINGS_HEADING_CLASS } from "./detail-section";
import { PrChip, storyPrChipModelFromRow } from "./pr-chip";
import { TaskStatusChips } from "./task-status-chips";

/** Same step as `TREE_INDENT` in `issue-tree.tsx` and `RAIL_INDENT` in `epic-story-rail.tsx`. */
const RAIL_INDENT = 24;

function RootSettingChip({
  testId,
  label,
  value,
  mono,
}: {
  testId: string;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <Badge
      variant="outline"
      data-testid={testId}
      className={cn("gap-1 font-normal", mono && "font-mono")}
    >
      <span className="text-muted-foreground">{label}</span> {value}
    </Badge>
  );
}

function WorkRowLabel({
  issue,
  derived,
  projectId,
  linkState,
  depth,
}: {
  issue: IssueRecord;
  derived: DerivedState | undefined;
  projectId: string;
  linkState: ReturnType<typeof issueBackNavigateState>;
  depth: number;
}) {
  const rowPr = useRowPrData(issue);
  const prChip = storyPrChipModelFromRow(issue, rowPr);
  const head = issue.kind === "task" ? taskHeadCommit(issue)?.slice(0, 7) : undefined;
  const reviewStale =
    issue.kind === "story" && Boolean(issue.review && derived?.reviewCurrent === false);
  return (
    <span
      className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1"
      style={depth > 0 ? { marginLeft: depth * RAIL_INDENT } : undefined}
    >
      <Link
        to={issuePath(projectId, issue.id)}
        state={linkState}
        className={cn(
          "truncate text-sm hover:underline",
          issue.kind === "story" ? "font-medium" : "font-normal",
        )}
      >
        {issue.title}
      </Link>
      {issue.kind === "story" && issue.branchName ? (
        <Badge
          variant="outline"
          data-testid={`effort-work-branch-${issue.id}`}
          className="font-mono text-[10px] font-normal"
        >
          {issue.branchName}
        </Badge>
      ) : null}
      {head ? (
        <span
          className="font-mono text-xs tabular-nums text-muted-foreground"
          data-testid={`effort-work-sha-${issue.id}`}
        >
          {head}
        </span>
      ) : null}
      {issue.kind === "story" ? (
        <StoryAxisChips
          storyStatus={derived?.storyStatus}
          review={issue.review}
          reviewStale={reviewStale}
          needsRebase={issue.needsRebase}
          retro={issue.retro}
          behind={derived?.behind}
        />
      ) : null}
      {issue.kind === "task" ? (
        <TaskStatusChips status={issue.status} behind={derived?.behind} />
      ) : null}
      <PrChip model={prChip} />
    </span>
  );
}

function WorkBranch({
  node,
  depth,
  derived,
  indexes,
  projectId,
  linkState,
}: {
  node: IssueNode;
  depth: number;
  derived: Record<string, DerivedState>;
  indexes: TreeRowIndexes;
  projectId: string;
  linkState: ReturnType<typeof issueBackNavigateState>;
}) {
  const { issue } = node;
  const state = derived[issue.id];
  const blocked = Boolean(state?.blocked);
  return (
    <Fragment>
      <RailNode
        state={issueRailNodeState(issue, state, indexes)}
        edge={blocked ? "dashed" : "solid"}
        className="items-center"
        data-testid={`effort-work-item-${issue.id}`}
      >
        <WorkRowLabel
          issue={issue}
          derived={state}
          projectId={projectId}
          linkState={linkState}
          depth={depth}
        />
      </RailNode>
      {node.children.map((child) => (
        <WorkBranch
          key={child.issue.id}
          node={child}
          depth={depth + 1}
          derived={derived}
          indexes={indexes}
          projectId={projectId}
          linkState={linkState}
        />
      ))}
    </Fragment>
  );
}

function RedecomposeButton({
  rootId,
  pending,
  onRedecompose,
}: {
  rootId: string;
  pending: boolean;
  onRedecompose: () => void;
}) {
  return (
    <Button
      type="button"
      variant="current"
      size="sm"
      data-testid={`effort-root-redecompose-${rootId}`}
      disabled={pending}
      onClick={onRedecompose}
    >
      <RefreshCw />
      Redecompose
    </Button>
  );
}

function RootActions({
  rootId,
  canUpdate,
  redecompose,
  pending,
  onPlace,
}: {
  rootId: string;
  canUpdate: boolean;
  redecompose: boolean;
  pending: boolean;
  onPlace: (action: "update" | "reconcile" | "redecompose") => void;
}) {
  if (canUpdate) {
    return (
      <span className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid={`effort-root-reconcile-${rootId}`}
          disabled={pending}
          onClick={() => onPlace("reconcile")}
        >
          Reconcile only
        </Button>
        <Button
          type="button"
          variant="current"
          size="sm"
          data-testid={`effort-root-update-${rootId}`}
          disabled={pending}
          onClick={() => onPlace("update")}
        >
          Update
        </Button>
      </span>
    );
  }
  if (!redecompose) return null;
  return (
    <RedecomposeButton
      rootId={rootId}
      pending={pending}
      onRedecompose={() => onPlace("redecompose")}
    />
  );
}

/** Work roots under an Effort, with placement for a behind root or a finished stack. */
export function EffortWorkTree({ effort }: { effort: EffortDetail }) {
  const list = useIssuesQuery("include", { enabled: effort.artifacts.work });
  const prs = useProjectPullRequestsQuery(effort.partOf);
  const place = usePlaceEffortWork(effort.id);
  const location = useLocation();
  if (!effort.artifacts.work) return null;

  const linkState = issueBackNavigateState(
    location.pathname,
    location.search,
    (location.state as IssueBackLocationState | null)?.issueBackStack,
  );
  const issues = list.data?.issues ?? [];
  const derived = list.data?.derived ?? {};
  const roots = rootsOfEffort(issues, effort.id);
  const visibleRoots = roots.filter((root) => !root.archived);
  const visibleIssues = issues.filter(
    (issue): issue is Extract<IssueRecord, { kind: "story" | "task" }> =>
      (issue.kind === "story" || issue.kind === "task") && !issue.archived,
  );
  const indexes = buildTreeRowIndexes(visibleIssues);
  const held =
    effort.placementChain !== undefined || effort.pendingDraft !== undefined;
  const anchorId = held
    ? undefined
    : redecomposeRootId(roots, issues, derived, effort.outline?.version);
  const anchorVisible = visibleRoots.some((root) => root.id === anchorId);

  return (
    <RowPrStoreProvider data={prs.data} error={prs.error}>
      <section className="flex flex-col gap-3" data-testid="effort-work">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DetailEyebrow>Work</DetailEyebrow>
          {anchorId && !anchorVisible ? (
            <RedecomposeButton
              rootId={anchorId}
              pending={place.isPending}
              onRedecompose={() =>
                place.mutate({ rootId: anchorId, action: "redecompose" })
              }
            />
          ) : null}
        </div>
        <EffortWorkList
          effort={effort}
          error={list.error}
          loaded={list.data !== undefined}
          roots={roots}
          visibleRoots={visibleRoots}
          visibleIssues={visibleIssues}
          derived={derived}
          indexes={indexes}
          linkState={linkState}
          held={held}
          anchorId={anchorId}
          pendingRootId={place.isPending ? place.variables?.rootId : undefined}
          onPlace={(rootId, action) => place.mutate({ rootId, action })}
        />
      </section>
    </RowPrStoreProvider>
  );
}

function EffortWorkList({
  effort,
  error,
  loaded,
  roots,
  visibleRoots,
  visibleIssues,
  derived,
  indexes,
  linkState,
  held,
  anchorId,
  pendingRootId,
  onPlace,
}: {
  effort: EffortDetail;
  error: Error | null;
  loaded: boolean;
  roots: Extract<IssueRecord, { kind: "root" }>[];
  visibleRoots: Extract<IssueRecord, { kind: "root" }>[];
  visibleIssues: Extract<IssueRecord, { kind: "story" | "task" }>[];
  derived: Record<string, DerivedState>;
  indexes: TreeRowIndexes;
  linkState: ReturnType<typeof issueBackNavigateState>;
  held: boolean;
  anchorId: string | undefined;
  pendingRootId: string | undefined;
  onPlace: (rootId: string, action: "update" | "reconcile" | "redecompose") => void;
}) {
  if (error) {
    return (
      <ShellInlineFault
        message={error.message}
        hint="Reload the page or try again in a moment."
      />
    );
  }
  if (!loaded) {
    return (
      <p role="status" className="font-mono text-[11px] text-muted-foreground">
        Loading work…
      </p>
    );
  }
  if (visibleRoots.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {roots.length === 0 ? "No work roots yet." : "Archived work roots are hidden."}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {visibleRoots.map((root) => (
        <WorkRootCard
          key={root.id}
          root={root}
          node={buildTree(visibleIssues, [root])[0]}
          effort={effort}
          derived={derived}
          indexes={indexes}
          linkState={linkState}
          canUpdate={rootCanUpdate(root, derived[root.id], held)}
          redecompose={anchorId === root.id}
          pending={pendingRootId === root.id}
          onPlace={(action) => onPlace(root.id, action)}
        />
      ))}
    </div>
  );
}

function WorkRootCard({
  root,
  node,
  effort,
  derived,
  indexes,
  linkState,
  canUpdate,
  redecompose,
  pending,
  onPlace,
}: {
  root: Extract<IssueRecord, { kind: "root" }>;
  node: IssueNode | undefined;
  effort: EffortDetail;
  derived: Record<string, DerivedState>;
  indexes: TreeRowIndexes;
  linkState: ReturnType<typeof issueBackNavigateState>;
  canUpdate: boolean;
  redecompose: boolean;
  pending: boolean;
  onPlace: (action: "update" | "reconcile" | "redecompose") => void;
}) {
  return (
    <article
      className="rounded-lg border border-border bg-card px-4 py-3.5"
      data-testid={`effort-work-root-${root.id}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={SETTINGS_HEADING_CLASS}>Work root</p>
          <p className="mt-1 font-mono text-sm text-foreground">{root.id}</p>
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            <RootSettingChip
              testId={`effort-root-merge-base-${root.id}`}
              label="base"
              value={root.mergeBaseOverride ?? CHIP_UNSET}
              mono
            />
            <RootSettingChip
              testId={`effort-root-merge-policy-${root.id}`}
              label="policy"
              value={
                root.mergePolicy ? MERGE_POLICY_LABELS[root.mergePolicy] : CHIP_UNSET
              }
            />
          </span>
        </div>
        <RootActions
          rootId={root.id}
          canUpdate={canUpdate}
          redecompose={redecompose}
          pending={pending}
          onPlace={onPlace}
        />
      </div>
      {node && node.children.length > 0 ? (
        <Rail className="mt-2" data-testid={`effort-work-rail-${root.id}`}>
          {node.children.map((child) => (
            <WorkBranch
              key={child.issue.id}
              node={child}
              depth={0}
              derived={derived}
              indexes={indexes}
              projectId={effort.partOf}
              linkState={linkState}
            />
          ))}
        </Rail>
      ) : null}
    </article>
  );
}
