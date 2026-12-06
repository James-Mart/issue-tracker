import { useState } from "react";
import type { IssueDetail } from "@server/schemas";
import { Button } from "@/components/ui/button";
import { useProjectWorktreesQuery } from "../api/queries";
import { storyMergeGuard } from "../lib/merge-guard";
import { CompactMetaItem } from "./compact-meta";
import { MetaFieldActions } from "./meta-row";
import { OpenPullRequestDialog } from "./open-pull-request-dialog";
import { ActionWithDisabledReason } from "./quiet-row-action";

/** Fixed-panel pull request row offering Open pull request before a PR exists. */
export function StoryOpenPullRequestRow({
  story,
  projectId,
}: {
  story: Extract<IssueDetail, { kind: "story" }>;
  projectId: string;
}) {
  const [open, setOpen] = useState(false);
  const { data: worktrees } = useProjectWorktreesQuery(projectId);
  const mergeGuard = storyMergeGuard(worktrees?.worktrees[story.id]);
  const openPrReasonId = `story-open-pr-reason-${story.id}`;
  const reasonId = mergeGuard.reason ? openPrReasonId : undefined;

  return (
    <div data-testid="story-open-pr-panel">
      <CompactMetaItem
        label="Pull request"
        value={
          <MetaFieldActions>
            <ActionWithDisabledReason
              reason={mergeGuard.reason}
              reasonId={reasonId}
              reasonTestId={openPrReasonId}
            >
              <Button
                type="button"
                size="sm"
                disabled={mergeGuard.blocked}
                title={mergeGuard.reason}
                aria-describedby={reasonId}
                onClick={() => setOpen(true)}
                data-testid="story-open-pr-trigger"
              >
                Open pull request
              </Button>
            </ActionWithDisabledReason>
          </MetaFieldActions>
        }
      />
      <OpenPullRequestDialog
        open={open}
        story={story}
        projectId={projectId}
        onOpenChange={setOpen}
      />
    </div>
  );
}
