import { useMemo, type ReactNode } from "react";
import { ArchiveRestore, ChevronRight } from "lucide-react";
import type { DerivedState, IssueRecord, ProjectStoryWorktree } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { githubPullRequestUrl } from "@server/services/github-pr-url";
import { ShellInlineFault } from "@/app/shell-state";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Rail, RailNode } from "@/components/ui/rail";
import { cn } from "@/lib/utils/cn";
import { shortSha } from "@/lib/utils/short-sha";
import type { StoryReviewActions } from "@/features/reviews/hooks/use-open-or-create-story-review";
import { storyHasTaskCommits } from "@/features/reviews/lib/story-review-entry";
import {
  useIssuesQuery,
  useProjectPullRequestsQuery,
  useProjectWorktreesQuery,
} from "../api/queries";
import { usePollUnknownMergeable } from "../hooks/use-poll-unknown-mergeable";
import { issuesById, storiesOnRoot } from "../lib/build-tree";
import { storyMergeGuard } from "../lib/merge-guard";
import {
  outlineCheckBlockForRoot,
  type OutlineCheckBlock,
} from "../lib/outline-check-blocked";
import { isUnknownMergeable } from "../lib/pr-facts";
import { waitedStoryId } from "../lib/waited-story";
import type {
  EffortLifecycle,
  LandedRoot,
  LifecycleArchivedRoot,
  LifecycleRoot,
  LifecycleSupersededRoot,
  LifecycleWait,
  RootState,
} from "../lib/effort-lifecycle";
import { issueRailNodeState } from "../lib/rail-state";
import { storyRailIndexes, type TreeRowIndexes } from "../lib/tree-row-indexes";
import { ArchiveToggleButton } from "./archive-issue-button";
import { StoryAxisChips } from "./axis-chips";
import { CopiedFromStoryLink } from "./copied-from-story-link";
import { StageBody, type StageBodyProps } from "./effort-later-stage-panels";
import {
  resolveStoryLanding,
  StoryLandingActions,
  type StoryPullRequests,
} from "./effort-story-landing";
import { workSettingsTitle, type WorkDialog } from "./effort-work-dialog";
import { IssueLink } from "./issue-link";
import { LeftOutStatement } from "./left-out-statement";
import { ActionWithDisabledReason } from "./quiet-row-action";
import {
  StackedStoryStartAction,
  stackedStoryStartVisible,
} from "./stacked-story-start-action";
import { StoryPushError, useStoryPush } from "./story-push-control";
import {
  useUnarchiveDerivedRootConfirm,
  type DerivedUnarchiveTarget,
} from "./unarchive-derived-root-dialog";

type StoryRecord = Extract<IssueRecord, { kind: "story" }>;

/** Ready for implementation has no chip; the wait strip states it. */
const ROOT_STATE_CHIPS: Record<
  Exclude<RootState, "ready">,
  { label: string; variant: NonNullable<BadgeProps["variant"]> }
> = {
  shaping: { label: "Shaping", variant: "inProgress" },
  "shape-ready": { label: "Shape ready", variant: "warn" },
  "plan-not-final": { label: "Plan not final", variant: "secondary" },
  queued: { label: "Queued", variant: "secondary" },
  implementing: { label: "Implementing", variant: "inProgress" },
  waiting: { label: "Waiting on kick-off", variant: "warn" },
  paused: { label: "Paused", variant: "secondary" },
  parked: { label: "Parked", variant: "secondary" },
  finished: { label: "Finished", variant: "secondary" },
  merged: { label: "Merged", variant: "done" },
};

function landedDate(at: string): string {
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

/** What landed: the PR or merge commit, then the date. */
function LandedLine({ landed }: { landed: LandedRoot }) {
  const prNumber = landed.pr ? githubPullRequestUrl(landed.pr)?.number : undefined;
  const change = landed.pr ? (
    <a
      href={landed.pr}
      target="_blank"
      rel="noreferrer"
      className="text-primary hover:underline"
    >
      {prNumber ? `PR #${prNumber}` : "PR"}
    </a>
  ) : landed.mergeCommit ? (
    shortSha(landed.mergeCommit)
  ) : null;
  return (
    <p
      className="font-mono text-[11px] tabular-nums text-muted-foreground"
      data-testid="effort-root-landed"
    >
      {change}
      {change ? " · " : null}
      <time dateTime={landed.mergedAt}>{landedDate(landed.mergedAt)}</time>
    </p>
  );
}

function WorkRootName({ id, dimmed }: { id: string; dimmed?: boolean }) {
  return (
    <IssueLink
      id={id}
      className={cn(
        "w-fit font-mono text-sm font-medium hover:underline",
        dimmed ? "text-muted-foreground hover:text-foreground" : "text-foreground",
      )}
    >
      {id}
    </IssueLink>
  );
}

/** A Story's title, linking to its page, with any chips beside it, over its id. */
function IssueIdentity({
  id,
  title,
  chips,
  dimmed,
}: {
  id: string;
  title: string;
  chips?: ReactNode;
  dimmed?: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <IssueLink
          id={id}
          className={cn(
            "truncate text-sm font-medium hover:underline",
            dimmed ? "text-muted-foreground hover:text-foreground" : "text-foreground",
          )}
        >
          {title}
        </IssueLink>
        {chips}
      </span>
      <span className="font-mono text-[11px] text-muted-foreground">{id}</span>
    </span>
  );
}

function StoryRailNode({
  story,
  state,
  indexes,
  neededOn,
  dimmed,
  children,
}: {
  story: StoryRecord;
  state: DerivedState | undefined;
  indexes: TreeRowIndexes;
  neededOn?: string;
  dimmed?: boolean;
  children?: ReactNode;
}) {
  return (
    <RailNode
      state={
        story.id === neededOn ? "needs-attention" : issueRailNodeState(story, state, indexes)
      }
      edge={state?.blocked ? "dashed" : "solid"}
      className="items-center"
      data-testid={`effort-story-${story.id}`}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <IssueIdentity
          id={story.id}
          title={story.title}
          chips={
            <>
              <StoryAxisChips storyStatus={state?.storyStatus} />
              {story.copiedFrom !== undefined ? (
                <CopiedFromStoryLink
                  sourceId={story.copiedFrom}
                  dimmed={dimmed}
                  testId={`effort-story-copied-from-${story.id}`}
                />
              ) : null}
            </>
          }
          dimmed={dimmed}
        />
        {children}
      </div>
    </RailNode>
  );
}

function StoryRailRow({
  story,
  issues,
  state,
  indexes,
  neededOn,
  outlineCheckBlocked,
  projectId,
  prs,
  worktree,
  reviews,
  onOpenPullRequest,
  onMergeStory,
}: {
  story: StoryRecord;
  issues: readonly IssueRecord[];
  state: DerivedState | undefined;
  indexes: TreeRowIndexes;
  neededOn: string | undefined;
  outlineCheckBlocked: OutlineCheckBlock | undefined;
  projectId: string;
  prs: StoryPullRequests;
  worktree: ProjectStoryWorktree | undefined;
  reviews: StoryReviewActions;
  onOpenPullRequest: (storyId: string) => void;
  onMergeStory: (storyId: string) => void;
}) {
  const push = useStoryPush({
    projectId,
    storyId: story.id,
    merged: story.merged,
    worktree,
  });
  const mergeGuard = storyMergeGuard(worktree);
  const hasCommits = storyHasTaskCommits(story.id, issues);
  const showStart = stackedStoryStartVisible(state);
  const landing = resolveStoryLanding({
    story,
    derived: state,
    issues,
    prs,
    worktree,
    hasCommits,
    reviews,
  });

  return (
    <StoryRailNode story={story} state={state} indexes={indexes} neededOn={neededOn}>
      {showStart || landing.hasActions ? (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1"
          data-testid={`effort-story-actions-${story.id}`}
        >
          <StackedStoryStartAction
            story={story}
            state={state}
            quiet
            outlineCheckBlocked={outlineCheckBlocked}
          />
          <StoryLandingActions
            storyId={story.id}
            projectId={projectId}
            landing={landing}
            reviews={reviews}
            push={push}
            mergeGuard={mergeGuard}
            onOpenPullRequest={onOpenPullRequest}
            onMerge={onMergeStory}
          />
        </div>
      ) : null}
      <StoryPushError storyId={story.id} error={push.error} className="mt-1" />
    </StoryRailNode>
  );
}

function StoryRail({
  stories,
  issues,
  derived,
  indexes,
  neededOn,
  outlineCheckBlocked,
  projectId,
  reviews,
  onOpenPullRequest,
  onMergeStory,
}: {
  stories: StoryRecord[];
  issues: readonly IssueRecord[];
  derived: Record<string, DerivedState>;
  indexes: TreeRowIndexes;
  /** The Story the human is needed on, which carries the amber dot. */
  neededOn: string | undefined;
  outlineCheckBlocked: OutlineCheckBlock | undefined;
  projectId: string;
  reviews: StoryReviewActions;
  onOpenPullRequest: (storyId: string) => void;
  onMergeStory: (storyId: string) => void;
}) {
  const prs = useProjectPullRequestsQuery(projectId);
  const worktrees = useProjectWorktreesQuery(projectId);
  usePollUnknownMergeable(
    projectId,
    stories.some((story) => isUnknownMergeable(prs.data?.prs[story.id])),
  );
  if (stories.length === 0) return null;
  return (
    <Rail className="mt-1" data-testid="effort-story-rail">
      {stories.map((story) => (
        <StoryRailRow
          key={story.id}
          story={story}
          issues={issues}
          state={derived[story.id]}
          indexes={indexes}
          neededOn={neededOn}
          outlineCheckBlocked={outlineCheckBlocked}
          projectId={projectId}
          prs={prs}
          worktree={worktrees.data?.worktrees[story.id]}
          reviews={reviews}
          onOpenPullRequest={onOpenPullRequest}
          onMergeStory={onMergeStory}
        />
      ))}
    </Rail>
  );
}

/** Read-only Story rail for a superseded work root: state and links, no work actions. */
function SupersededStoryRail({
  rootId,
  stories,
  derived,
  indexes,
}: {
  rootId: string;
  stories: StoryRecord[];
  derived: Record<string, DerivedState>;
  indexes: TreeRowIndexes;
}) {
  if (stories.length === 0) return null;
  return (
    <Rail className="mt-1" data-testid={`effort-superseded-story-rail-${rootId}`}>
      {stories.map((story) => (
        <StoryRailNode
          key={story.id}
          story={story}
          state={derived[story.id]}
          indexes={indexes}
          dimmed
        />
      ))}
    </Rail>
  );
}

function RootCard({
  root,
  actions,
  children,
}: {
  root: LifecycleRoot;
  actions: ReactNode[];
  children: ReactNode;
}) {
  const chip = root.state === "ready" ? undefined : ROOT_STATE_CHIPS[root.state];
  const behind = root.behind && root.state !== "merged";
  return (
    <article
      className="flex flex-col gap-2 rounded-lg border border-border bg-card px-4 py-3.5"
      data-testid="effort-work-root"
      data-root-state={root.state}
    >
      <WorkRootName id={root.id} />
      {root.source ? (
        <p
          className="font-mono text-[11px] text-muted-foreground"
          data-testid="effort-root-derived-from"
        >
          Derived from{" "}
          <IssueLink id={root.source} className="text-primary hover:underline">
            {root.source}
          </IssueLink>
        </p>
      ) : null}
      {root.leftOut ? (
        <LeftOutStatement statement={root.leftOut} testId="effort-root-left-out" />
      ) : null}
      {chip || behind || actions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {chip ? (
            <Badge variant={chip.variant} data-testid="effort-root-state">
              {chip.label}
            </Badge>
          ) : null}
          {behind ? (
            <Badge variant="warn" data-testid="effort-root-behind">
              Behind
            </Badge>
          ) : null}
          {actions}
        </div>
      ) : null}
      {root.landed ? <LandedLine landed={root.landed} /> : null}
      {children}
    </article>
  );
}

function SupersededRoots({
  superseded,
  issues,
  derived,
  indexes,
}: {
  superseded: readonly LifecycleSupersededRoot[];
  issues: readonly IssueRecord[] | undefined;
  derived: Record<string, DerivedState> | undefined;
  indexes: TreeRowIndexes;
}) {
  if (superseded.length === 0) return null;
  return (
    <div className="flex flex-col gap-3" data-testid="effort-superseded-roots">
      <p
        className="font-mono text-[11px] text-muted-foreground"
        data-testid="effort-superseded-caption"
      >
        Superseded by the active work root
      </p>
      {superseded.map((entry) => (
        <article
          key={entry.id}
          className="flex flex-col gap-2 rounded-lg border border-border/60 bg-card/50 px-4 py-3.5"
          data-testid={`effort-superseded-root-${entry.id}`}
        >
          <WorkRootName id={entry.id} dimmed />
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="secondary"
              className="bg-secondary/50 text-muted-foreground"
              data-testid={`effort-superseded-badge-${entry.id}`}
            >
              Superseded
            </Badge>
          </div>
          {issues && derived ? (
            <SupersededStoryRail
              rootId={entry.id}
              stories={storiesOnRoot(issues, entry.id)}
              derived={derived}
              indexes={indexes}
            />
          ) : (
            <p role="status" className="font-mono text-[11px] text-muted-foreground">
              Loading Stories…
            </p>
          )}
        </article>
      ))}
    </div>
  );
}

function WorkRootDisclosure({
  label,
  count,
  testId,
  children,
}: {
  label: string;
  count: number;
  testId: string;
  children: ReactNode;
}) {
  return (
    <details className="group rounded-lg border border-border bg-card" data-testid={testId}>
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 px-3 text-sm text-muted-foreground marker:content-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="h-3.5 w-3.5 shrink-0 motion-safe:transition-transform group-open:rotate-90"
        />
        {label} ({count})
      </summary>
      <ul className="flex flex-col gap-3 border-t border-border px-4 py-3">{children}</ul>
    </details>
  );
}

function EarlierRoots({ history }: { history: EffortLifecycle["history"] }) {
  if (history.length === 0) return null;
  return (
    <WorkRootDisclosure
      label="Earlier merged work roots"
      count={history.length}
      testId="effort-earlier-roots"
    >
      {history.map((entry) => (
        <li key={entry.id} className="flex flex-col gap-1">
          <WorkRootName id={entry.id} />
          <LandedLine landed={entry} />
        </li>
      ))}
    </WorkRootDisclosure>
  );
}

function ArchivedRootUnarchiveControl({
  entry,
  onUnarchiveDerived,
}: {
  entry: LifecycleArchivedRoot;
  onUnarchiveDerived: (target: DerivedUnarchiveTarget) => void;
}) {
  const testId = `effort-root-unarchive-${entry.id}`;
  if (!entry.source && !entry.unarchiveRefusal) {
    return <ArchiveToggleButton id={entry.id} archived testId={testId} />;
  }
  const refusal = entry.unarchiveRefusal;
  const sourceId = entry.source;
  const reasonId = refusal ? `effort-root-unarchive-reason-${entry.id}` : undefined;
  const button = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={Boolean(refusal)}
      title={refusal}
      aria-describedby={reasonId}
      data-testid={testId}
      onClick={
        !refusal && sourceId
          ? () => onUnarchiveDerived({ rootId: entry.id, sourceId })
          : undefined
      }
    >
      <ArchiveRestore className="h-4 w-4" />
      Unarchive
    </Button>
  );
  return (
    <ActionWithDisabledReason reason={refusal} reasonId={reasonId} reasonTestId={reasonId}>
      {button}
    </ActionWithDisabledReason>
  );
}

function ArchivedRoots({
  archived,
  onUnarchiveDerived,
}: {
  archived: readonly LifecycleArchivedRoot[];
  onUnarchiveDerived: (target: DerivedUnarchiveTarget) => void;
}) {
  if (archived.length === 0) return null;
  return (
    <WorkRootDisclosure
      label="Archived work roots"
      count={archived.length}
      testId="effort-archived-roots"
    >
      {archived.map((entry) => (
        <li
          key={entry.id}
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
          data-testid={`effort-archived-root-${entry.id}`}
        >
          <WorkRootName id={entry.id} />
          <ArchivedRootUnarchiveControl
            entry={entry}
            onUnarchiveDerived={onUnarchiveDerived}
          />
        </li>
      ))}
    </WorkRootDisclosure>
  );
}

/**
 * The Work root stage body: the first-slot work root (active, or latest merged
 * when none is active), any superseded work roots beneath it, earlier merged
 * work roots, and archived work roots.
 */
export function EffortWorkRootPanel({
  effort,
  stage,
  actions,
  rootActions,
  wait,
  reviews,
  onOpenPullRequest,
  onMergeStory,
  onSettings,
}: StageBodyProps & {
  effort: EffortDetail;
  /** The root's buttons the strip does not already carry. */
  rootActions: ReactNode[];
  wait: LifecycleWait | undefined;
  reviews: StoryReviewActions;
  onOpenPullRequest: (storyId: string) => void;
  onMergeStory: (storyId: string) => void;
  onSettings: (dialog: WorkDialog) => void;
}) {
  const { root, superseded, history, archived } = effort.lifecycle;
  const list = useIssuesQuery("include");
  const issues = list.data?.issues;
  const byId = useMemo(() => issuesById(issues ?? []), [issues]);
  const indexes = useMemo(() => storyRailIndexes(issues ?? []), [issues]);
  const rootStories = useMemo(
    () => (root && issues ? storiesOnRoot(issues, root.id) : []),
    [issues, root],
  );
  const outlineCheckBlocked =
    root && list.data
      ? outlineCheckBlockForRoot(root.id, list.data.derived, (id) => byId.get(id)?.title)
      : undefined;
  const unarchiveDerived = useUnarchiveDerivedRootConfirm(effort.id);

  const settingsDialog = stage.settings?.dialog;
  const settings =
    settingsDialog === "decompose" || settingsDialog === "update" ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-testid="effort-work-settings"
        onClick={() => onSettings(settingsDialog)}
      >
        {workSettingsTitle(settingsDialog)}…
      </Button>
    ) : null;

  return (
    <StageBody stage={stage} actions={actions} settings={settings}>
      {list.error ? (
        <ShellInlineFault
          message={list.error.message}
          hint="Reload the page or try again in a moment."
        />
      ) : null}
      {root ? (
        <RootCard root={root} actions={rootActions}>
          {list.data ? (
            <StoryRail
              stories={rootStories}
              issues={list.data.issues}
              derived={list.data.derived}
              indexes={indexes}
              neededOn={waitedStoryId(wait, byId)}
              outlineCheckBlocked={outlineCheckBlocked}
              projectId={effort.partOf}
              reviews={reviews}
              onOpenPullRequest={onOpenPullRequest}
              onMergeStory={onMergeStory}
            />
          ) : (
            <p role="status" className="font-mono text-[11px] text-muted-foreground">
              Loading Stories…
            </p>
          )}
        </RootCard>
      ) : archived.length === 0 &&
        superseded.length === 0 &&
        list.data &&
        stage.state !== "skipped" ? (
        <p className="text-sm text-muted-foreground" data-testid="effort-no-root">
          No open work root yet.
        </p>
      ) : null}
      <SupersededRoots
        superseded={superseded}
        issues={issues}
        derived={list.data?.derived}
        indexes={indexes}
      />
      <EarlierRoots history={history} />
      <ArchivedRoots
        archived={archived}
        onUnarchiveDerived={unarchiveDerived.requestUnarchive}
      />
      {unarchiveDerived.dialog}
    </StageBody>
  );
}
