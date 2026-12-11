import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, GitCompare } from "lucide-react";
import { PatchDiff } from "@pierre/diffs/react";
import type { OutlineDraftOwner } from "@server/schemas";
import type { EffortDetail, EffortOutline } from "@server/services/efforts";
import { ShellInlineFault } from "@/app/shell-state";
import { APP_THEME } from "@/lib/theme/theme";
import { reviewIssuePath } from "@/features/reviews/lib/links";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useOutlineBodyQuery, useOutlineDiffQuery } from "../api/queries";
import { linkedRootVersionLabel } from "../lib/effort-detail";
import { issuePath } from "../lib/links";
import type { LifecycleStage } from "../lib/effort-lifecycle";
import { useIssueTitle } from "../hooks/use-issue-title";
import { DetailEyebrow } from "./detail-section";
import { LaunchStorybookButton } from "./effort-outline-storybook";
import { Markdown } from "./markdown";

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

const PUBLISHED_BODY_UNCHANGED =
  " — the published body below is unchanged until the draft lands or is discarded.";

const STORY_SYNC_DRAFT_CLAUSE = "'s synced commits drafted the change";

const REVIEW_OWNS_DRAFT_CLAUSE = " owns an open outline draft";

function draftNoteLink(
  projectId: string,
  owner: OutlineDraftOwner,
  title: string,
): { to: string; label: string; clause: string } {
  if ("story" in owner) {
    return {
      to: issuePath(projectId, owner.story),
      label: title,
      clause: STORY_SYNC_DRAFT_CLAUSE,
    };
  }
  return {
    to: reviewIssuePath(projectId, owner.review),
    label: "Review",
    clause: REVIEW_OWNS_DRAFT_CLAUSE,
  };
}

function EffortOutlineDraftNote({
  projectId,
  owner,
}: {
  projectId: string;
  owner: OutlineDraftOwner;
}) {
  const title = useIssueTitle("story" in owner ? owner.story : owner.review);
  const link = draftNoteLink(projectId, owner, title);
  return (
    <p
      className="rounded-md border border-[hsl(var(--current)/0.4)] bg-card px-3 py-2 text-sm text-muted-foreground"
      data-testid="effort-outline-draft"
    >
      <Link to={link.to} title={title} className="text-primary hover:underline">
        {link.label}
      </Link>
      {link.clause}
      {PUBLISHED_BODY_UNCHANGED}
    </p>
  );
}

function OutlineHeading({ version, settings }: { version?: ReactNode; settings: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <DetailEyebrow>Outline</DetailEyebrow>
      {version}
      {settings}
    </div>
  );
}

function Toolbar({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

function OutlineReader({
  effort,
  outline,
  settings,
  actions,
}: {
  effort: EffortDetail;
  outline: EffortOutline;
  settings: ReactNode;
  actions: ReactNode;
}) {
  const { versions, version: latest } = outline;
  const previous = versions.at(-2) ?? latest;
  const [selected, setSelected] = useState(latest);
  const [comparing, setComparing] = useState(false);
  const [diffFrom, setDiffFrom] = useState(previous);
  const [diffTo, setDiffTo] = useState(latest);
  const version = versions.includes(selected) ? selected : latest;
  const older = !comparing && version !== latest;
  const query = useOutlineBodyQuery(effort.id, version, older);
  const olderPending = older && (query.isPending || query.isError);
  const body = older ? (query.data?.body ?? "") : outline.body;

  const versionControl =
    versions.length < 2 || comparing ? (
      <p
        className="font-mono text-xs tabular-nums text-muted-foreground"
        data-testid="effort-outline-version"
      >
        {linkedRootVersionLabel(latest, latest)}
      </p>
    ) : (
      <EffortOutlineVersionSelect
        label="Outline version"
        testId="effort-outline-version"
        version={version}
        latest={latest}
        versions={versions}
        onChange={setSelected}
      />
    );

  return (
    <>
      <OutlineHeading version={versionControl} settings={settings} />
      <Toolbar>
        {comparing ? (
          <>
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
          </>
        ) : versions.length >= 2 ? (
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
        ) : null}
        {actions}
        <LaunchStorybookButton effortId={effort.id} />
      </Toolbar>
      {effort.pendingDraft ? (
        <EffortOutlineDraftNote projectId={effort.partOf} owner={effort.pendingDraft} />
      ) : null}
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
        <div className="min-w-0 max-w-full" data-testid="effort-outline-body">
          <Markdown renderMermaid>{body}</Markdown>
        </div>
      ) : null}
    </>
  );
}

/**
 * The Outline stage body: the rendered outline with its version, or the empty
 * state whose actions start one.
 */
export function EffortOutlinePanel({
  effort,
  stage,
  actions,
  onPlanSettings,
}: {
  effort: EffortDetail;
  stage: LifecycleStage;
  /** The stage's buttons the strip does not already carry. */
  actions: ReactNode[];
  onPlanSettings: () => void;
}) {
  const settings =
    stage.settings?.dialog === "plan" ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-testid="effort-plan-settings"
        onClick={onPlanSettings}
      >
        Plan settings…
      </Button>
    ) : null;

  return (
    <section className="flex flex-col gap-3" data-testid="effort-outline-panel">
      {effort.outline ? (
        <OutlineReader
          key={`${effort.id}:${effort.outline.version}`}
          effort={effort}
          outline={effort.outline}
          settings={settings}
          actions={actions}
        />
      ) : stage.state === "running" ? (
        <OutlineHeading settings={settings} />
      ) : (
        <>
          <OutlineHeading settings={settings} />
          <div
            className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-4 py-6 text-center"
            data-testid="effort-outline-empty"
          >
            <p className="text-sm text-muted-foreground">{stage.reason ?? "No outline yet."}</p>
            {actions.length > 0 ? <Toolbar>{actions}</Toolbar> : null}
          </div>
        </>
      )}
    </section>
  );
}
