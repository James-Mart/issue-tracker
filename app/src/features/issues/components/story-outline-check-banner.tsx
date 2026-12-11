import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { CircleAlert, Loader2 } from "lucide-react";
import type { CommitSyncCheck, IssueDetail } from "@server/schemas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WAITING_ON_OUTLINE_LABEL } from "@/features/reviews/lib/review-submission-ui";
import { cn } from "@/lib/utils/cn";
import { useStoryOutlineCheckRecovery } from "../api/outline-check-actions";
import { effortStagePath } from "../lib/links";

type StoryDetail = Extract<IssueDetail, { kind: "story" }>;
type RenderedCheckStatus =
  | "queued"
  | "checking"
  | "waiting"
  | "reconciling"
  | "failed";

const COORDINATION_HOLD_PHRASE = "Coordination is holding this Story.";
const FAILED_DISMISS_COPY =
  "Dismiss keeps the current plan and lets coordination continue.";

function BannerShell({
  status,
  tone = "default",
  heading,
  body,
  actions,
}: {
  status: RenderedCheckStatus;
  tone?: "default" | "warning";
  heading: ReactNode;
  body: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section
      role="status"
      data-testid="story-outline-check-banner"
      data-status={status}
      className={cn(
        "flex flex-col gap-1.5 rounded-lg border bg-card px-4 py-3.5",
        tone === "warning" ? "border-warning" : "border-border",
      )}
    >
      {heading}
      <p className="text-sm text-muted-foreground">
        {body} {COORDINATION_HOLD_PHRASE}
      </p>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </section>
  );
}

function ActiveHeading({ label }: { label: string }) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-semibold [color:hsl(var(--current))]">
      <Loader2
        className="h-4 w-4 shrink-0 motion-safe:animate-spin"
        aria-hidden
      />
      <span>{label}</span>
    </h2>
  );
}

function QueuedOutlineCheckBanner() {
  return (
    <BannerShell
      status="queued"
      heading={
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            Outline check
          </h2>
          <Badge variant="todo" className="font-mono">
            queued
          </Badge>
        </div>
      }
      body="Another outline check is still open on this Effort. This check starts on its own when that one finishes."
    />
  );
}

function CheckingOutlineCheckBanner({ count }: { count: number }) {
  return (
    <BannerShell
      status="checking"
      heading={<ActiveHeading label="Checking commits against the outline" />}
      body={
        <>
          Comparing{" "}
          <span className="font-mono font-medium tabular-nums text-foreground">
            {count}
          </span>{" "}
          {count === 1 ? "commit" : "commits"} added by Sync from commits to the
          Effort plan. It finishes on its own when nothing changes.
        </>
      }
    />
  );
}

function WaitingOutlineCheckBanner({
  projectId,
  effortId,
}: {
  projectId: string;
  effortId: string;
}) {
  return (
    <BannerShell
      status="waiting"
      tone="warning"
      heading={
        <h2 className="text-sm font-semibold text-foreground">
          {WAITING_ON_OUTLINE_LABEL}
        </h2>
      }
      body={
        <>
          The synced commits change what the outline says. Answer{" "}
          <strong className="font-medium text-foreground">Yes</strong>,{" "}
          <strong className="font-medium text-foreground">Not now</strong>, or{" "}
          <strong className="font-medium text-foreground">Amend</strong> on the{" "}
          <Link
            to={effortStagePath(projectId, effortId, "outline")}
            className="font-medium text-primary underline-offset-4 hover:underline"
            data-testid="story-outline-check-effort-link"
          >
            Effort Outline stage
          </Link>
          .
        </>
      }
    />
  );
}

function ReconcilingOutlineCheckBanner({
  version,
}: {
  version: CommitSyncCheck["version"];
}) {
  return (
    <BannerShell
      status="reconciling"
      heading={<ActiveHeading label="Updating Story description" />}
      body={
        version !== undefined ? (
          <>
            You approved outline{" "}
            <span className="font-mono font-medium tabular-nums text-foreground">
              v{version}
            </span>
            . This Story&apos;s description is being refreshed to match. It
            finishes on its own.
          </>
        ) : (
          "This Story's description is being refreshed to match the approved outline. It finishes on its own."
        )
      }
    />
  );
}

function failedCheckBody(reason: string | undefined): string {
  if (!reason) return FAILED_DISMISS_COPY;
  const stop = /[.!?]$/.test(reason) ? "" : ".";
  return `${reason}${stop} ${FAILED_DISMISS_COPY}`;
}

function FailedOutlineCheckBanner({
  storyId,
  reason,
}: {
  storyId: string;
  reason: string | undefined;
}) {
  const recovery = useStoryOutlineCheckRecovery(storyId);
  const pending = recovery.isPending;
  return (
    <BannerShell
      status="failed"
      heading={
        <h2 className="flex items-center gap-2 text-sm font-semibold text-[hsl(var(--blocked))]">
          <CircleAlert className="h-4 w-4 shrink-0" aria-hidden />
          <span>Outline check stopped</span>
        </h2>
      }
      body={failedCheckBody(reason)}
      actions={
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            data-testid="story-outline-check-retry"
            onClick={() => recovery.mutate("retry")}
          >
            Retry
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            data-testid="story-outline-check-dismiss"
            onClick={() => recovery.mutate("dismiss")}
          >
            Dismiss
          </Button>
        </>
      }
    />
  );
}

/**
 * Story overview banner while a commit-sync outline check is open:
 * queued, checking, waiting, reconciling, or failed.
 */
export function StoryOutlineCheckBanner({ issue }: { issue: StoryDetail }) {
  const { projectId = "" } = useParams();
  const check = issue.commitSyncCheck;
  if (!check || check.status === "settled") {
    return null;
  }

  switch (check.status) {
    case "queued":
      return <QueuedOutlineCheckBanner />;
    case "checking":
      return <CheckingOutlineCheckBanner count={check.commits.length} />;
    case "waiting":
      return (
        <WaitingOutlineCheckBanner
          projectId={projectId}
          effortId={check.outline}
        />
      );
    case "reconciling":
      return <ReconcilingOutlineCheckBanner version={check.version} />;
    case "failed":
      return (
        <FailedOutlineCheckBanner
          storyId={issue.id}
          reason={check.failure?.reason}
        />
      );
  }
}
