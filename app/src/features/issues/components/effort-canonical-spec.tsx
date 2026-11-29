import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Attachment } from "@server/services/attachments";
import type { EffortDetail, EffortOutline } from "@server/services/efforts";
import { ShellInlineFault } from "@/app/shell-state";
import { reviewIssuePath } from "@/features/reviews/lib/links";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useStartDescriber } from "../api/effort-placement";
import { useStartEffortPlanningSession } from "../api/mutations";
import { useIdeaFilesQuery, useOutlineBodyQuery } from "../api/queries";
import {
  ideaFileLinkHref,
  ideaFilesApiPath,
  markdownMentionsFile,
} from "../lib/attachments";
import { writeEffortChannelTabParam } from "../lib/issue-detail-tabs";
import { linkedRootVersionLabel } from "../lib/project-outlines";
import { useIssueTitle } from "../hooks/use-issue-title";
import { DetailEyebrow } from "./detail-section";
import { Markdown } from "./markdown";
import { NamedFileGroups } from "./named-file-gallery";

function EffortIdeaBody({
  effortId,
  text,
  files,
}: {
  effortId: string;
  text: string;
  files: Attachment[] | undefined;
}) {
  const relativeHref = useCallback(
    (href: string) => ideaFileLinkHref(href, effortId),
    [effortId],
  );
  const extra = (files ?? []).filter(
    (file) => !markdownMentionsFile(text, file.name),
  );
  if (!text.trim() && extra.length === 0) return null;
  return (
    <div className="flex flex-col gap-3" data-testid="effort-idea-body">
      {text.trim() ? (
        <Markdown relativeHref={relativeHref}>{text}</Markdown>
      ) : null}
      {extra.length > 0 ? (
        <NamedFileGroups
          items={extra}
          hrefFor={(item) => ideaFilesApiPath(effortId, item.name)}
        />
      ) : null}
    </div>
  );
}

function EffortOriginalIdeaDialog({
  effort,
  open,
  onOpenChange,
}: {
  effort: EffortDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const files = useIdeaFilesQuery(effort.id, open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="effort-original-idea-dialog"
        className="max-h-[min(85vh,40rem)] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>Original idea</DialogTitle>
        </DialogHeader>
        {files.error ? (
          <ShellInlineFault
            message={files.error.message}
            hint="Reload the page or try again in a moment."
          />
        ) : null}
        {files.isPending ? (
          <p role="status" className="font-mono text-[11px] text-muted-foreground">
            Loading idea…
          </p>
        ) : (
          <EffortIdeaBody
            effortId={effort.id}
            text={effort.ideaText}
            files={files.data}
          />
        )}
        {!files.isPending &&
        !effort.ideaText.trim() &&
        (files.data?.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">No idea text yet.</p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function EffortOutlineVersion({
  version,
  latest,
  versions,
  onChange,
}: {
  version: number;
  latest: number;
  versions: number[];
  onChange: (version: number) => void;
}) {
  if (versions.length < 2) {
    return (
      <p
        className="font-mono text-xs tabular-nums text-muted-foreground"
        data-testid="effort-outline-version"
      >
        {linkedRootVersionLabel(latest, latest)}
      </p>
    );
  }
  return (
    <Select value={String(version)} onValueChange={(next) => onChange(Number(next))}>
      <SelectTrigger
        aria-label="Outline version"
        data-testid="effort-outline-version"
        className="h-8 w-auto min-w-[8.5rem] gap-2 px-2.5 font-mono text-xs tabular-nums"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {versions.map((item) => (
          <SelectItem key={item} value={String(item)}>
            {linkedRootVersionLabel(item, latest)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function EffortOutlineDraftNote({
  projectId,
  reviewId,
}: {
  projectId: string;
  reviewId: string;
}) {
  const title = useIssueTitle(reviewId);
  return (
    <p
      className="rounded-md border border-[hsl(var(--current)/0.4)] bg-card px-3 py-2 text-sm text-muted-foreground"
      data-testid="effort-outline-draft"
    >
      <Link
        to={reviewIssuePath(projectId, reviewId)}
        title={title}
        className="text-primary hover:underline"
      >
        Review
      </Link>
      {" owns an open outline draft — the published body below is unchanged until the draft lands or is discarded."}
    </p>
  );
}

function EffortOutlineSpec({
  effort,
  outline,
}: {
  effort: EffortDetail;
  outline: EffortOutline;
}) {
  const [selected, setSelected] = useState(outline.version);
  const [ideaOpen, setIdeaOpen] = useState(false);
  const version = outline.versions.includes(selected) ? selected : outline.version;
  const older = version !== outline.version;
  const query = useOutlineBodyQuery(effort.id, version, older);
  const olderPending = older && (query.isPending || query.isError);
  const body = older ? (query.data?.body ?? "") : outline.body;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DetailEyebrow>Canonical spec</DetailEyebrow>
        <EffortOutlineVersion
          version={version}
          latest={outline.version}
          versions={outline.versions}
          onChange={setSelected}
        />
      </div>
      {effort.pendingDraft ? (
        <EffortOutlineDraftNote
          projectId={effort.partOf}
          reviewId={effort.pendingDraft.review}
        />
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        data-testid="effort-original-idea"
        onClick={() => setIdeaOpen(true)}
      >
        Original idea
      </Button>
      {older && query.isPending ? (
        <p role="status" className="font-mono text-[11px] text-muted-foreground">
          Loading version…
        </p>
      ) : null}
      {older && query.error ? (
        <ShellInlineFault
          message={query.error.message}
          hint="Check the version, then reload."
        />
      ) : null}
      {!olderPending && body ? (
        <div data-testid="effort-outline-body">
          <Markdown>{body}</Markdown>
        </div>
      ) : null}
      <EffortOriginalIdeaDialog
        effort={effort}
        open={ideaOpen}
        onOpenChange={setIdeaOpen}
      />
    </>
  );
}

function EffortPlanButton({ effortId }: { effortId: string }) {
  const start = useStartEffortPlanningSession(effortId);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="w-fit"
      disabled={start.isPending}
      aria-busy={start.isPending || undefined}
      data-testid="effort-plan"
      onClick={() => start.mutate(undefined)}
    >
      {start.isPending ? "Starting…" : "Plan"}
    </Button>
  );
}

const DESCRIBE_BUSY_REASON =
  "Wait for the live run on this effort's agent channels to finish.";

function EffortDescribeButton({
  effortId,
  channelsBusy,
}: {
  effortId: string;
  channelsBusy: boolean;
}) {
  const start = useStartDescriber(effortId);
  const [, setSearchParams] = useSearchParams();
  const button = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="w-fit"
      disabled={start.isPending || channelsBusy}
      aria-busy={start.isPending || undefined}
      aria-label={channelsBusy ? DESCRIBE_BUSY_REASON : undefined}
      data-testid="effort-describe"
      onClick={() =>
        start.mutate(undefined, {
          onSuccess: () =>
            setSearchParams(
              (prev) => writeEffortChannelTabParam(prev, "decomposition"),
              { replace: true },
            ),
        })
      }
    >
      {start.isPending ? "Starting…" : "Initialize outline from work"}
    </Button>
  );
  if (!channelsBusy) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{button}</span>
      </TooltipTrigger>
      <TooltipContent>{DESCRIBE_BUSY_REASON}</TooltipContent>
    </Tooltip>
  );
}

function EffortIdeaSpec({
  effort,
  showPlan,
  sessionsPending,
  channelsBusy,
}: {
  effort: EffortDetail;
  showPlan: boolean;
  sessionsPending: boolean;
  channelsBusy: boolean;
}) {
  const files = useIdeaFilesQuery(effort.id, true);
  const hasText = effort.ideaText.trim().length > 0;
  const knownFiles = files.data;
  const hasFiles = (knownFiles?.length ?? 0) > 0;
  const waiting = files.isPending || sessionsPending;
  return (
    <>
      <DetailEyebrow>Canonical spec</DetailEyebrow>
      {files.error ? (
        <ShellInlineFault
          message={files.error.message}
          hint="Reload the page or try again in a moment."
        />
      ) : null}
      <EffortIdeaBody
        effortId={effort.id}
        text={effort.ideaText}
        files={knownFiles}
      />
      {!hasText && !hasFiles && !waiting ? (
        <p className="text-sm text-muted-foreground">
          {showPlan
            ? "No idea text yet. Plan starts a session that grills this idea."
            : "No idea text yet. A planning session is already open."}
        </p>
      ) : null}
      {showPlan || effort.artifacts.work ? (
        <div className="flex flex-wrap items-center gap-2">
          {showPlan ? <EffortPlanButton effortId={effort.id} /> : null}
          {effort.artifacts.work ? (
            <EffortDescribeButton effortId={effort.id} channelsBusy={channelsBusy} />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** Outline when one exists; otherwise the idea and the actions that start its outline. */
export function EffortCanonicalSpec({
  effort,
  showPlan,
  sessionsPending,
  channelsBusy,
}: {
  effort: EffortDetail;
  showPlan: boolean;
  /** True while the planning-session list has not arrived, so the empty idea copy waits. */
  sessionsPending: boolean;
  /** One of the Effort's agent channels has a live run, so a describer start would be refused. */
  channelsBusy: boolean;
}) {
  return (
    <section className="flex flex-col gap-3" data-testid="effort-canonical-spec">
      {effort.outline ? (
        <EffortOutlineSpec
          key={`${effort.id}:${effort.outline.version}`}
          effort={effort}
          outline={effort.outline}
        />
      ) : (
        <EffortIdeaSpec
          effort={effort}
          showPlan={showPlan}
          sessionsPending={sessionsPending}
          channelsBusy={channelsBusy}
        />
      )}
    </section>
  );
}
