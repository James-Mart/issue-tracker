import { useMemo, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import type { IssueDetail, IssuesResponse } from "@server/schemas";
import { isArchived } from "@server/services/archived-visibility";
import { StoryCodeReviewRow } from "@/features/reviews/components/story-code-review-row";
import { useProjectWorktreesQuery } from "../api/queries";
import { useIssuesWithArchived } from "../hooks/use-issues-with-archived";
import {
  IssueLinkResolution,
  useSupplementedById,
  type IssueSupplement,
} from "../hooks/use-supplemented-by-id";
import {
  canOfferOpenPullRequest,
  isStoryOnSupersededWorkRoot,
} from "../lib/derived";
import {
  storyGitMetaScalars,
  type GitMetaScalar,
} from "../lib/git-meta-scalars";
import { CompactMetaItem } from "./compact-meta";
import {
  StoryGitHeadScalarRows,
  StoryGitMetaScalars,
  StoryGitStackedOnRow,
  TaskGitMetaScalars,
} from "./issue-git-meta-scalars";
import { PrStatusPanel } from "./pr-status-panel";
import { StoryOpenPullRequestRow } from "./story-open-pull-request-row";
import {
  StoryPushButton,
  StoryPushError,
  useStoryPush,
} from "./story-push-control";
import { StoryWorktreeRowFromIssuesResponse } from "./story-worktree-row";

export type GitStackPanelSection = "editable" | "fixed" | "both";

export type StoryGitStackModel = {
  mergeBase?: string;
  storyScalars: GitMetaScalar[];
  beforeStackedOn: ReactNode;
  pushNode: ReactNode;
  prNode: ReactNode | null;
};

function StoryGitPushRow({
  issue,
  projectId,
}: {
  issue: Extract<IssueDetail, { kind: "story" }>;
  projectId: string;
}) {
  const { data } = useProjectWorktreesQuery(projectId);
  const push = useStoryPush({
    projectId,
    storyId: issue.id,
    merged: issue.merged,
    worktree: data?.worktrees[issue.id],
  });
  if (!push.visible) return null;
  return (
    <div className="flex flex-col gap-2" data-testid={`story-git-push-${issue.id}`}>
      <CompactMetaItem
        label="Push"
        value={<StoryPushButton storyId={issue.id} push={push} />}
      />
      <StoryPushError storyId={issue.id} error={push.error} />
    </div>
  );
}

/** Pure story-git derived UI (shared by Overview split and standalone stack panel). */
export function buildStoryGitStackModel(
  issue: Extract<IssueDetail, { kind: "story" }>,
  data: IssuesResponse,
  projectId: string,
): StoryGitStackModel {
  const mergeBase = data.derived[issue.id]?.mergeBase;
  const superseded = isStoryOnSupersededWorkRoot(issue, data.derived);
  const storyScalars = storyGitMetaScalars(issue, mergeBase);
  const beforeStackedOn = (
    <StoryCodeReviewRow projectId={projectId} story={issue} allowStart={!superseded} />
  );
  const pushNode = superseded ? null : (
    <StoryGitPushRow issue={issue} projectId={projectId} />
  );
  let prNode: ReactNode | null = null;
  if (issue.prUrl) {
    prNode = (
      <PrStatusPanel
        story={{ ...issue, prUrl: issue.prUrl }}
        projectId={projectId}
        allowMerge={!superseded}
      />
    );
  } else if (
    !superseded &&
    canOfferOpenPullRequest(issue, data.derived[issue.id], data.issues)
  ) {
    prNode = <StoryOpenPullRequestRow story={issue} projectId={projectId} />;
  }

  return { mergeBase, storyScalars, beforeStackedOn, pushNode, prNode };
}

function renderStoryGitPanel(
  issue: Extract<IssueDetail, { kind: "story" }>,
  panel: GitStackPanelSection,
  supplement: IssueSupplement,
  model: StoryGitStackModel,
  worktreeRow: ReactNode,
): ReactNode {
  const { mergeBase, storyScalars, beforeStackedOn, pushNode, prNode } = model;

  const resolution = (
    <IssueLinkResolution
      missingIds={supplement.missingIds}
      accept={supplement.accept}
      reject={supplement.reject}
    />
  );

  if (panel === "both") {
    return (
      <>
        {resolution}
        <StoryGitMetaScalars
          issue={issue}
          mergeBase={mergeBase}
          scalars={storyScalars}
          beforeStackedOn={beforeStackedOn}
          supplement={supplement}
        />
        {pushNode}
        {prNode}
        {worktreeRow}
      </>
    );
  }

  if (panel === "editable") {
    return (
      <>
        {resolution}
        {beforeStackedOn}
        <StoryGitStackedOnRow
          issue={issue}
          mergeBase={mergeBase}
          scalars={storyScalars}
          supplement={supplement}
        />
      </>
    );
  }

  return (
    <>
      <StoryGitHeadScalarRows
        issue={issue}
        mergeBase={mergeBase}
        scalars={storyScalars}
      />
      {pushNode}
      {prNode}
      {worktreeRow}
    </>
  );
}

/** Overview: split panels; caller owns `useSupplementedById` + `buildStoryGitStackModel`. */
export function GitStackPanelStoryOverviewPart({
  issue,
  panel,
  supplement,
  model,
  worktreeRow,
}: {
  issue: Extract<IssueDetail, { kind: "story" }>;
  panel: "editable" | "fixed";
  supplement: IssueSupplement;
  model: StoryGitStackModel;
  /** When set, rendered after the pull request row for `panel="fixed"` only. */
  worktreeRow?: ReactNode;
}) {
  return renderStoryGitPanel(
    issue,
    panel,
    supplement,
    model,
    worktreeRow ?? null,
  );
}

function GitStackPanelStoryWithHook({
  issue,
  data,
  panel,
}: {
  issue: Extract<IssueDetail, { kind: "story" }>;
  data: IssuesResponse;
  panel: GitStackPanelSection;
}) {
  const { projectId = "" } = useParams();
  const chainIds = issue.stackedOn ? [issue.stackedOn] : [];
  const supplement = useSupplementedById(chainIds, issue, data.issues);
  const model = useMemo(
    () => buildStoryGitStackModel(issue, data, projectId),
    [issue, data, projectId],
  );
  const worktreeRow = (
    <StoryWorktreeRowFromIssuesResponse
      issue={issue}
      projectId={projectId}
      supplement={supplement}
      data={data}
    />
  );
  return renderStoryGitPanel(issue, panel, supplement, model, worktreeRow);
}

function GitStackPanelTask({
  issue,
  data,
  panel,
}: {
  issue: Extract<IssueDetail, { kind: "task" }>;
  data: IssuesResponse;
  panel: GitStackPanelSection;
}) {
  const supplement = useSupplementedById([issue.partOf], issue, data.issues);
  const issueRecords = useMemo(
    () => [...supplement.byId.values()],
    [supplement.byId],
  );

  const resolution = (
    <IssueLinkResolution
      missingIds={supplement.missingIds}
      accept={supplement.accept}
      reject={supplement.reject}
    />
  );

  const body = (
    <>
      {resolution}
      <TaskGitMetaScalars issue={issue} issues={issueRecords} />
    </>
  );
  if (panel === "editable") {
    return null;
  }
  return body;
}

/** Git/stack body when the issues snapshot is already loaded (Overview shares one list per issue). */
export function GitStackPanelInner({
  issue,
  data,
  panel = "both",
}: {
  issue: IssueDetail;
  data: IssuesResponse;
  panel?: GitStackPanelSection;
}) {
  if (issue.kind === "task") {
    return <GitStackPanelTask issue={issue} data={data} panel={panel} />;
  }

  if (issue.kind !== "story") {
    return null;
  }

  return <GitStackPanelStoryWithHook issue={issue} data={data} panel={panel} />;
}

/** Git/spec rows for story/task detail (fragments; parent owns panel chrome). */
export function GitStackPanel({
  issue,
  panel = "both",
}: {
  issue: IssueDetail;
  /** `both` preserves the pre-split single-block layout (tests and callers). */
  panel?: GitStackPanelSection;
}) {
  const { data } = useIssuesWithArchived(isArchived(issue));
  if (!data) return null;
  return <GitStackPanelInner issue={issue} panel={panel} data={data} />;
}
