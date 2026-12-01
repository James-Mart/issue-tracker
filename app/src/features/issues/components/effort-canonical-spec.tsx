import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, GitCompare } from "lucide-react";
import { PatchDiff } from "@pierre/diffs/react";
import type { Attachment } from "@server/services/attachments";
import type { EffortDetail, EffortOutline } from "@server/services/efforts";
import { ShellInlineFault } from "@/app/shell-state";
import { APP_THEME } from "@/lib/theme/theme";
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
import {
  useIdeaFilesQuery,
  useOutlineBodyQuery,
  useOutlineDiffQuery,
} from "../api/queries";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import {
  ideaFileLinkHref,
  ideaFilesApiPath,
  markdownMentionsFile,
} from "../lib/attachments";
import { linkedRootVersionLabel } from "../lib/effort-detail";
import { writeEffortChannelTabParam } from "../lib/issue-detail-tabs";
import { useIssueTitle } from "../hooks/use-issue-title";
import { DetailEyebrow } from "./detail-section";
import { EffortIdeaEditor } from "./effort-idea-editor";
import { IdeaFileChipRow } from "./idea-file-chip-row";
import { Markdown } from "./markdown";
import { PlannerModelSelect } from "./planner-model-select";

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
      <IdeaFileChipRow
        files={extra}
        hrefFor={(name) => ideaFilesApiPath(effortId, name)}
      />
      {text.trim() ? (
        <Markdown relativeHref={relativeHref} renderMermaid>{text}</Markdown>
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

function EffortOutlineVersionSelect({
  label,
  testId,
  version,
  latest,
  versions,
  onChange,
}: {
  label: string;
  testId: string;
  version: number;
  latest: number;
  versions: number[];
  onChange: (version: number) => void;
}) {
  return (
    <Select value={String(version)} onValueChange={(next) => onChange(Number(next))}>
      <SelectTrigger
        aria-label={label}
        data-testid={testId}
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

function EffortOutlineDiff({
  effortId,
  from,
  to,
}: {
  effortId: string;
  from: number;
  to: number;
}) {
  const query = useOutlineDiffQuery(effortId, from, to);
  if (query.isPending) {
    return (
      <p role="status" className="font-mono text-[11px] text-muted-foreground">
        Loading diff…
      </p>
    );
  }
  if (query.error) {
    return (
      <ShellInlineFault
        message={query.error.message}
        hint="Check the versions, then reload."
      />
    );
  }
  if (query.data.diff === "") {
    return (
      <p className="text-sm text-muted-foreground" data-testid="effort-outline-diff-empty">
        No changes.
      </p>
    );
  }
  return (
    <div
      className="overflow-hidden rounded-lg border border-border"
      data-testid="effort-outline-diff"
    >
      <PatchDiff
        patch={query.data.diff}
        options={{
          disableFileHeader: true,
          diffStyle: "unified",
          overflow: "wrap",
          themeType: APP_THEME,
        }}
      />
    </div>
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
  const { versions, version: latest } = outline;
  const previous = versions.at(-2) ?? latest;
  const [selected, setSelected] = useState(latest);
  const [comparing, setComparing] = useState(false);
  const [diffFrom, setDiffFrom] = useState(previous);
  const [diffTo, setDiffTo] = useState(latest);
  const [ideaOpen, setIdeaOpen] = useState(false);
  const version = versions.includes(selected) ? selected : latest;
  const older = !comparing && version !== latest;
  const query = useOutlineBodyQuery(effort.id, version, older);
  const olderPending = older && (query.isPending || query.isError);
  const body = older ? (query.data?.body ?? "") : outline.body;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DetailEyebrow>Canonical spec</DetailEyebrow>
        {versions.length < 2 ? (
          <p
            className="font-mono text-xs tabular-nums text-muted-foreground"
            data-testid="effort-outline-version"
          >
            {linkedRootVersionLabel(latest, latest)}
          </p>
        ) : comparing ? (
          <div className="flex flex-wrap items-center gap-2">
            <EffortOutlineVersionSelect
              label="From version"
              testId="effort-outline-diff-from"
              version={diffFrom}
              latest={latest}
              versions={versions}
              onChange={setDiffFrom}
            />
            <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            <EffortOutlineVersionSelect
              label="To version"
              testId="effort-outline-diff-to"
              version={diffTo}
              latest={latest}
              versions={versions}
              onChange={setDiffTo}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="effort-outline-back-to-read"
              onClick={() => setComparing(false)}
            >
              Back to read
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="effort-outline-compare"
              onClick={() => {
                setDiffFrom(previous);
                setDiffTo(latest);
                setComparing(true);
              }}
            >
              <GitCompare />
              Compare versions
            </Button>
            <EffortOutlineVersionSelect
              label="Outline version"
              testId="effort-outline-version"
              version={version}
              latest={latest}
              versions={versions}
              onChange={setSelected}
            />
          </div>
        )}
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
      {comparing ? (
        <EffortOutlineDiff effortId={effort.id} from={diffFrom} to={diffTo} />
      ) : null}
      {!comparing && !olderPending && body ? (
        <div data-testid="effort-outline-body">
          <Markdown renderMermaid>{body}</Markdown>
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

/** Plan, with a planner model picker when the human is the stakeholder. */
function EffortPlanButton({ effort }: { effort: EffortDetail }) {
  const start = useStartEffortPlanningSession(effort.id);
  const [model, setModel] = useState<string | undefined>();
  const manual = effort.stakeholder === undefined;
  return (
    <>
      {manual ? (
        <PlannerModelSelect
          value={model}
          disabled={start.isPending}
          onChange={setModel}
        />
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        disabled={start.isPending}
        aria-busy={start.isPending || undefined}
        data-testid="effort-plan"
        onClick={() => start.mutate(manual ? { model } : undefined)}
      >
        {start.isPending ? "Starting…" : "Plan"}
      </Button>
    </>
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
  ideaUpload,
  showPlan,
  channelsBusy,
}: {
  effort: EffortDetail;
  ideaUpload: UploadAttachmentMutation;
  showPlan: boolean;
  channelsBusy: boolean;
}) {
  return (
    <>
      <EffortIdeaEditor effort={effort} upload={ideaUpload} />
      {showPlan || effort.artifacts.work ? (
        <div className="flex flex-wrap items-center gap-2">
          {showPlan ? <EffortPlanButton effort={effort} /> : null}
          {effort.artifacts.work ? (
            <EffortDescribeButton effortId={effort.id} channelsBusy={channelsBusy} />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** Outline when one exists; otherwise the editable idea and the actions that start its outline. */
export function EffortCanonicalSpec({
  effort,
  ideaUpload,
  showPlan,
  channelsBusy,
}: {
  effort: EffortDetail;
  ideaUpload: UploadAttachmentMutation;
  showPlan: boolean;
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
          ideaUpload={ideaUpload}
          showPlan={showPlan}
          channelsBusy={channelsBusy}
        />
      )}
    </section>
  );
}
