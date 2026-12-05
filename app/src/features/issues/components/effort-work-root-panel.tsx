import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { DerivedState, IssueRecord, ProjectStoryWorktree } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { githubPullRequestUrl } from "@server/services/github-pr-url";
import { ShellInlineFault } from "@/app/shell-state";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Rail, RailNode } from "@/components/ui/rail";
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
import { isUnknownMergeable } from "../lib/pr-facts";
import { waitedStoryId } from "../lib/waited-story";
import type {
  EffortLifecycle,
  LandedRoot,
  LifecycleRoot,
  LifecycleWait,
  RootState,
} from "../lib/effort-lifecycle";
import { rootsOfEffort } from "../lib/effort-work";
import { issueRailNodeState } from "../lib/rail-state";
import { buildTreeRowIndexes, type TreeRowIndexes } from "../lib/tree-row-indexes";
import { ArchiveToggleButton } from "./archive-issue-button";
import { StoryAxisChips } from "./axis-chips";
import { StageBody, type StageBodyProps } from "./effort-later-stage-panels";
import {
  resolveStoryLanding,
  StoryLandingActions,
  type StoryPullRequests,
} from "./effort-story-landing";
import { workSettingsTitle, type WorkDialog } from "./effort-work-dialog";
import { IssueLink } from "./issue-link";
import {
  StackedStoryStartAction,
  stackedStoryStartVisible,
} from "./stacked-story-start-action";
import { StoryPushError, useStoryPush } from "./story-push-control";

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

/** An issue's title, linking to its page, with any chips beside it, over its id. */
function IssueIdentity({ id, title, chips }: { id: string; title: string; chips?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <IssueLink id={id} className="truncate text-sm font-medium text-foreground hover:underline">
          {title}
        </IssueLink>
        {chips}
      </span>
      <span className="font-mono text-[11px] text-muted-foreground">{id}</span>
    </span>
  );
}

function StoryRailRow({
  story,
  issues,
  state,
  indexes,
  neededOn,
  projectId,
  prs,
  worktree,
  reviews,
  onMergeStory,
}: {
  story: StoryRecord;
  issues: readonly IssueRecord[];
  state: DerivedState | undefined;
  indexes: TreeRowIndexes;
  neededOn: string | undefined;
  projectId: string;
  prs: StoryPullRequests;
  worktree: ProjectStoryWorktree | undefined;
  reviews: StoryReviewActions;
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
    prs,
    worktree,
    hasCommits,
    reviews,
  });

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
          chips={<StoryAxisChips storyStatus={state?.storyStatus} />}
        />
        {showStart || landing.hasActions ? (
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1"
            data-testid={`effort-story-actions-${story.id}`}
          >
            <StackedStoryStartAction story={story} state={state} quiet />
            <StoryLandingActions
              storyId={story.id}
              projectId={projectId}
              landing={landing}
              reviews={reviews}
              push={push}
              mergeGuard={mergeGuard}
              onMerge={onMergeStory}
            />
          </div>
        ) : null}
        <StoryPushError storyId={story.id} error={push.error} className="mt-1" />
      </div>
    </RailNode>
  );
}

function StoryRail({
  stories,
  issues,
  derived,
  indexes,
  neededOn,
  projectId,
  reviews,
  onMergeStory,
}: {
  stories: StoryRecord[];
  issues: readonly IssueRecord[];
  derived: Record<string, DerivedState>;
  indexes: TreeRowIndexes;
  /** The Story the human is needed on, which carries the amber dot. */
  neededOn: string | undefined;
  projectId: string;
  reviews: StoryReviewActions;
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
          projectId={projectId}
          prs={prs}
          worktree={worktrees.data?.worktrees[story.id]}
          reviews={reviews}
          onMergeStory={onMergeStory}
        />
      ))}
    </Rail>
  );
}

function RootCard({
  root,
  title,
  actions,
  children,
}: {
  root: LifecycleRoot;
  title: string;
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
      <IssueIdentity id={root.id} title={title} />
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

function EarlierRoots({
  history,
  titleOf,
}: {
  history: EffortLifecycle["history"];
  titleOf: (id: string) => string;
}) {
  if (history.length === 0) return null;
  return (
    <details className="group rounded-lg border border-border bg-card" data-testid="effort-earlier-roots">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 px-3 text-sm text-muted-foreground marker:content-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="h-3.5 w-3.5 shrink-0 motion-safe:transition-transform group-open:rotate-90"
        />
        Earlier merged roots ({history.length})
      </summary>
      <ul className="flex flex-col gap-3 border-t border-border px-4 py-3">
        {history.map((entry) => (
          <li key={entry.id} className="flex flex-col gap-1">
            <IssueIdentity id={entry.id} title={titleOf(entry.id)} />
            <LandedLine landed={entry} />
          </li>
        ))}
      </ul>
    </details>
  );
}

function ArchivedRoots({ roots }: { roots: Extract<IssueRecord, { kind: "root" }>[] }) {
  return (
    <ul className="flex flex-col gap-2" data-testid="effort-archived-roots">
      {roots.map((root) => (
        <li
          key={root.id}
          className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3.5"
        >
          <IssueIdentity id={root.id} title={root.title} />
          <ArchiveToggleButton id={root.id} archived testId={`effort-root-unarchive-${root.id}`} />
        </li>
      ))}
    </ul>
  );
}

/** Unarchived Stories of the root in stack order, with the indexes their rail states read. */
function useRootStories(issues: readonly IssueRecord[] | undefined, rootId: string | undefined) {
  return useMemo(() => {
    const list = issues ?? [];
    const work = list.filter(
      (issue) => (issue.kind === "story" || issue.kind === "task") && !issue.archived,
    );
    return {
      stories: rootId ? storiesOnRoot(list, rootId) : [],
      indexes: buildTreeRowIndexes(work),
    };
  }, [issues, rootId]);
}

/**
 * The Work root stage body: the current root with its state, actions, and
 * Story rail, what earlier roots landed, or the archived roots to bring back.
 */
export function EffortWorkRootPanel({
  effort,
  stage,
  actions,
  rootActions,
  wait,
  reviews,
  onMergeStory,
  onSettings,
}: StageBodyProps & {
  effort: EffortDetail;
  /** The root's buttons the strip does not already carry. */
  rootActions: ReactNode[];
  wait: LifecycleWait | undefined;
  reviews: StoryReviewActions;
  onMergeStory: (storyId: string) => void;
  onSettings: (dialog: WorkDialog) => void;
}) {
  const { root, history } = effort.lifecycle;
  const list = useIssuesQuery("include");
  const issues = list.data?.issues;
  const [showArchived, setShowArchived] = useState(false);
  const byId = useMemo(() => issuesById(issues ?? []), [issues]);
  const { stories, indexes } = useRootStories(issues, root?.id);
  // The lifecycle can name a root before the issues list refetch includes it.
  const titleOf = (id: string) => byId.get(id)?.title ?? id;
  const archivedRoots = root ? [] : rootsOfEffort(issues ?? [], effort.id).filter((r) => r.archived);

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
  const showArchivedButton = (
    <Button
      key="show-archived"
      type="button"
      variant="ghost"
      size="sm"
      aria-pressed={showArchived}
      data-testid="effort-show-archived-roots"
      onClick={() => setShowArchived((current) => !current)}
    >
      Show archived
    </Button>
  );

  return (
    <StageBody
      stage={stage}
      actions={archivedRoots.length > 0 ? [showArchivedButton, ...actions] : actions}
      settings={settings}
    >
      {list.error ? (
        <ShellInlineFault message={list.error.message} hint="Reload the page or try again in a moment." />
      ) : null}
      {root ? (
        <RootCard root={root} title={titleOf(root.id)} actions={rootActions}>
          {list.data ? (
            <StoryRail
              stories={stories}
              issues={list.data.issues}
              derived={list.data.derived}
              indexes={indexes}
              neededOn={waitedStoryId(wait, byId)}
              projectId={effort.partOf}
              reviews={reviews}
              onMergeStory={onMergeStory}
            />
          ) : (
            <p role="status" className="font-mono text-[11px] text-muted-foreground">
              Loading Stories…
            </p>
          )}
        </RootCard>
      ) : archivedRoots.length === 0 && list.data && stage.state !== "skipped" ? (
        <p className="text-sm text-muted-foreground" data-testid="effort-no-root">
          No open work root yet.
        </p>
      ) : null}
      {showArchived && archivedRoots.length > 0 ? <ArchivedRoots roots={archivedRoots} /> : null}
      <EarlierRoots history={history} titleOf={titleOf} />
    </StageBody>
  );
}
