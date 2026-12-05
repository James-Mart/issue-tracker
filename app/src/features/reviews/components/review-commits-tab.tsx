import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type {
  ReviewCommitSummary,
  ReviewCommits,
  ReviewView,
} from "@server/schemas";
import { ShellInlineFault, ShellLoadingState } from "@/app/shell-state";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils/cn";
import { shortSha } from "@/lib/utils/short-sha";
import {
  changedFileRowClass,
  DiffLineCounts,
} from "@/features/issues/components/changed-file-row";
import { useReviewDiffQuery } from "../api/queries";
import type { ReviewMarkOverrides } from "../lib/review-scope";
import {
  allChangesReviewedCount,
  diffLineTotals,
  fileCountLabel,
} from "../lib/review-files";
import { pullRequestHeadSha } from "../lib/pull-request-head";
import {
  ALL_CHANGES_SCOPE,
  commitReviewedCount,
} from "../lib/review-scope";
import { ReviewNoCommits } from "./review-no-commits";

function formatCommitAuthoredAt(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at;
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function ScopeStats({
  files,
  additions,
  deletions,
  reviewed,
  total,
}: {
  files: number;
  additions: number;
  deletions: number;
  reviewed: number;
  total: number;
}) {
  return (
    <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
      <span>{fileCountLabel(files)}</span>{" "}
      <DiffLineCounts additions={additions} deletions={deletions} />
      <span data-testid="review-scope-progress">
        {" "}
        · {reviewed} / {total} files
      </span>
    </p>
  );
}

function ScopeRadio({
  scopeId,
  selected,
  onSelect,
  unpushed = false,
  children,
}: {
  scopeId: string;
  selected: boolean;
  onSelect: (scope: string) => void;
  unpushed?: boolean;
  children: ReactNode;
}) {
  return (
    <li
      data-testid="review-scope-row"
      data-scope={scopeId}
      data-selected={selected ? "true" : "false"}
      data-unpushed={unpushed ? "true" : undefined}
      className="flex flex-col gap-2"
    >
      <label
        className={cn(
          "flex min-w-0 w-full cursor-pointer items-start gap-2.5",
          changedFileRowClass(selected),
          "px-3 py-2.5 font-sans focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
        )}
      >
        <input
          type="radio"
          name="review-scope"
          value={scopeId}
          checked={selected}
          data-testid="review-scope-radio"
          className="mt-0.5 size-4 shrink-0 accent-[hsl(var(--current))] focus-visible:outline-none"
          onChange={() => onSelect(scopeId)}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 break-words [&>*]:min-w-0">
          {children}
        </div>
      </label>
      {/* The selected row's item is where a later card expands. Nothing renders there yet. */}
    </li>
  );
}

function CommitScopeHeading({ commit }: { commit: ReviewCommitSummary }) {
  return (
    <div className="flex flex-col gap-0.5 text-sm text-foreground shell:flex-row shell:flex-wrap shell:items-center shell:gap-x-2">
      <span className="flex items-center gap-x-2">
        <span className="shrink-0 font-mono text-[12px] text-muted-foreground">
          {shortSha(commit.sha)}
        </span>
        {commit.unpushed ? (
          <Badge
            variant="secondary"
            className="shrink-0 px-1.5 py-0 text-[11px] leading-4"
          >
            Unpushed
          </Badge>
        ) : null}
      </span>
      <span>{commit.subject}</span>
    </div>
  );
}

export function ReviewCommitsPanel({
  projectId,
  storyId,
  review,
  commits,
  scope,
  overrides,
  onScopeChange,
}: {
  projectId: string;
  storyId: string;
  review: ReviewView;
  commits: UseQueryResult<ReviewCommits>;
  scope: string;
  overrides: ReviewMarkOverrides;
  onScopeChange: (scope: string) => void;
}) {
  const hasCommits = (commits.data?.commits.length ?? 0) > 0;
  const allDiff = useReviewDiffQuery(projectId, storyId, ALL_CHANGES_SCOPE, {
    enabled: hasCommits,
    reviewId: storyId ? undefined : review.id,
    headSha: pullRequestHeadSha(storyId, review),
  });
  const error = commits.error ?? (hasCommits ? allDiff.error : null);

  if (error) {
    return (
      <ShellInlineFault
        message={error.message}
        hint="Check the project workspace, then reload."
      />
    );
  }
  const commitList = commits.data;
  const allFiles =
    commitList && commitList.commits.length > 0 ? allDiff.data?.files : undefined;
  if (!commitList || (commitList.commits.length > 0 && !allFiles)) {
    return <ShellLoadingState label="Loading commits…" />;
  }
  if (!allFiles) {
    return <ReviewNoCommits eyebrow="Commits" />;
  }

  const allTotals = diffLineTotals(allFiles);
  const allProgress = allChangesReviewedCount(
    review,
    allFiles,
    overrides[ALL_CHANGES_SCOPE],
  );

  return (
    <div
      className="min-h-0 min-w-0 flex-1 overflow-y-auto"
      data-testid="review-commits-tab"
    >
      <div role="radiogroup" aria-label="Review scope">
        <ul className="flex flex-col gap-2">
          <ScopeRadio
            scopeId={ALL_CHANGES_SCOPE}
            selected={scope === ALL_CHANGES_SCOPE}
            onSelect={onScopeChange}
          >
            <span className="text-sm font-medium text-foreground">All changes</span>
            <ScopeStats
              files={allFiles.length}
              additions={allTotals.additions}
              deletions={allTotals.deletions}
              reviewed={allProgress.reviewed}
              total={allProgress.total}
            />
          </ScopeRadio>
          {commitList.commits.map((commit) => {
            const progress = commitReviewedCount(
              review,
              commit.sha,
              overrides[commit.sha],
            );
            return (
              <ScopeRadio
                key={commit.sha}
                scopeId={commit.sha}
                selected={scope === commit.sha}
                onSelect={onScopeChange}
                unpushed={commit.unpushed}
              >
                <CommitScopeHeading commit={commit} />
                <span className="text-xs text-muted-foreground">
                  {commit.author}
                  {" · "}
                  <time dateTime={commit.authoredAt}>
                    {formatCommitAuthoredAt(commit.authoredAt)}
                  </time>
                </span>
                <ScopeStats
                  files={commit.files}
                  additions={commit.additions}
                  deletions={commit.deletions}
                  reviewed={progress.reviewed}
                  total={progress.total}
                />
              </ScopeRadio>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
