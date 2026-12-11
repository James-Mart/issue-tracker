import { useMemo, type ReactNode } from "react";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { tabTitleEntityName, useTabTitle } from "@/lib/tab-title/use-tab-title";
import { ArrowLeft } from "lucide-react";
import { isArchived } from "@server/services/archived-visibility";
import type { IssueDetail, ProjectLabel } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { ApiError } from "@/lib/api/errors";
import {
  ShellFaultDetail,
  ShellInlineFault,
  ShellLoadingState,
  ShellState,
} from "@/app/shell-state";
import { PageShell } from "@/components/page-shell";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils/cn";
import { useIssueDetailQuery, useIssuesQuery } from "../api/queries";
import { useIssuesWithArchived } from "../hooks/use-issues-with-archived";
import {
  MissingIssueRecords,
  useSupplementedById,
} from "../hooks/use-supplemented-by-id";
import { useUploadAttachment, useUploadIdeaFile } from "../api/mutations";
import {
  useIssueDetailFileUpload,
  type UploadAttachmentMutation,
} from "../hooks/use-issue-detail-file-upload";
import { issueBelongsToProject, issuesById } from "../lib/build-tree";
import {
  issueDetailTabNeedsBoundedShell,
  issueDetailTabTitleSuffix,
  mobileChannelChromeForTab,
  resolveIssueDetailTab,
  tabsForIssueDetail,
  type IssueDetailTab,
} from "../lib/issue-detail-tabs";
import { projectHomeTitleSuffix } from "../lib/project-home";
import { projectPath } from "../lib/links";
import { reviewIssuePath } from "@/features/reviews/lib/links";
import {
  issueBackTo,
  peekIssueBack,
  popIssueBack,
  type IssueBackLocationState,
} from "../lib/issue-back";
import { projectCatalogLabels } from "../lib/project-labels";
import { IssueMetaPanel } from "./issue-meta-panel";
import { IssueDetailHeader } from "./issue-detail-header";
import { IssueDetailTabs } from "./issue-detail-tabs";
import { ProjectHome } from "./project-home";
import { StoryHumanRequestCard } from "./story-human-request-card";
import { StoryOutlineCheckBanner } from "./story-outline-check-banner";
import { StoryTaskRail } from "./story-task-rail";
import { IssueAttachmentsSection } from "./attachments-panel";
import { IssueValidationSection } from "./validation-captures-panel";
import { IssueDescriptionField } from "./issue-description-field";
import { IssueCommentsSection } from "./comments/comments-section";
import { OverviewIconToolbar } from "./overview-icon-toolbar";
import { supportsAttachments } from "../lib/attachments";
import { isEffortDetail } from "../lib/effort-detail";
import { EffortPage } from "./effort-page";

/** Match Agents: subtract the app top bar (3rem), not raw 100svh. */
const BOUNDED_DETAIL_SHELL_CLASS =
  "h-[calc(100svh-3rem)] min-h-0 overflow-hidden";

/**
 * Own-flow area for `surfaces-detail-flow`. Story: single-spine task Rail.
 * Other kinds leave the slot empty.
 */
function OwnFlowSlot({ issue }: { issue: IssueDetail }) {
  if (issue.kind !== "story") return null;
  return (
    <div data-region="own-flow">
      <StoryTaskRail issue={issue} />
    </div>
  );
}

function IssueOverviewPanel({
  issue,
  upload,
  catalog,
}: {
  issue: IssueDetail;
  upload?: UploadAttachmentMutation;
  catalog: ProjectLabel[];
}) {
  return (
    <div className="flex flex-col gap-4">
      <IssueMetaPanel issue={issue} catalog={catalog} />
      <OverviewIconToolbar issue={issue} />
      {issue.kind === "story" ? (
        <>
          <StoryOutlineCheckBanner issue={issue} />
          <StoryHumanRequestCard issue={issue} />
        </>
      ) : null}
      <OwnFlowSlot issue={issue} />
      <IssueAttachmentsSection issue={issue} upload={upload} />
      <IssueValidationSection issue={issue} />
      <IssueDescriptionField issue={issue} upload={upload} />
      <IssueCommentsSection issue={issue} />
    </div>
  );
}

function IssueDetailBody({
  issue,
  upload,
  catalog,
  projectId,
  tabs,
  compactChannelChrome,
}: {
  issue: IssueDetail;
  upload?: UploadAttachmentMutation;
  catalog: ProjectLabel[];
  projectId: string;
  tabs: readonly IssueDetailTab[];
  compactChannelChrome: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col",
        compactChannelChrome ? "gap-0" : "gap-4",
      )}
    >
      {compactChannelChrome ? null : (
        <div className="shrink-0" data-testid="issue-detail-header">
          <IssueDetailHeader issue={issue} catalog={catalog} />
        </div>
      )}

      {issue.kind === "project" ? (
        <ProjectHome issue={issue} projectId={projectId} upload={upload} />
      ) : (
        <IssueDetailTabs
          issue={issue}
          projectId={projectId}
          tabs={tabs}
          overview={
            <IssueOverviewPanel
              issue={issue}
              upload={upload}
              catalog={catalog}
            />
          }
        />
      )}
    </div>
  );
}

/** Owns the shared upload mutation + page drop/paste target for attachable issues. */
function IssueDetailAttachable({
  issue,
  projectId,
  backLink,
  catalog,
  tabs,
  boundShell,
  compactChannelChrome,
}: {
  issue: IssueDetail;
  projectId: string;
  backLink: ReactNode;
  catalog: ProjectLabel[];
  tabs: readonly IssueDetailTab[];
  boundShell: boolean;
  compactChannelChrome: boolean;
}) {
  const upload = useUploadAttachment(issue.id);
  const { rootProps } = useIssueDetailFileUpload(upload);

  return (
    <PageShell
      {...rootProps}
      className={cn(
        boundShell && BOUNDED_DETAIL_SHELL_CLASS,
        compactChannelChrome && "gap-0 px-0 py-0",
        rootProps.className,
      )}
    >
      {compactChannelChrome ? null : (
        <div className="shrink-0" data-testid="issue-detail-back">
          {backLink}
        </div>
      )}
      <IssueDetailBody
        issue={issue}
        upload={upload}
        catalog={catalog}
        projectId={projectId}
        tabs={tabs}
        compactChannelChrome={compactChannelChrome}
      />
    </PageShell>
  );
}

function useIssueDetailShellFlags(
  issue: IssueDetail | undefined,
  tabs: readonly IssueDetailTab[],
  tabParam: string | null,
): { boundShell: boolean; compactChannelChrome: boolean } {
  const isMobile = useIsMobile();
  return useMemo(() => {
    if (!issue) return { boundShell: false, compactChannelChrome: false };
    // The project home, including a supporting-doc iframe, scrolls inside
    // the page so the reading area can fill.
    if (issue.kind === "project") {
      return { boundShell: true, compactChannelChrome: false };
    }
    const active = resolveIssueDetailTab(tabParam, tabs);
    const boundShell = issueDetailTabNeedsBoundedShell(active, tabs);
    return {
      boundShell,
      compactChannelChrome: mobileChannelChromeForTab(isMobile, active, tabs),
    };
  }, [issue, isMobile, tabParam, tabs]);
}

function IssueBackLink({ projectId }: { projectId: string }) {
  const location = useLocation();
  const issueBackStack = (location.state as IssueBackLocationState | null)
    ?.issueBackStack;
  const backEntry = peekIssueBack(issueBackStack);
  const backTo = backEntry ? issueBackTo(backEntry) : projectPath(projectId);
  return (
    <Link
      to={backTo}
      state={{ issueBackStack: popIssueBack(issueBackStack) }}
      className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-4 w-4" />
      Back
    </Link>
  );
}

function DetailPending({
  id,
  projectId,
  isLoading,
  error,
}: {
  id: string;
  projectId: string;
  isLoading: boolean;
  error: Error | null;
}) {
  const missing = error instanceof ApiError && error.status === 404;
  useTabTitle(tabTitleEntityName(undefined, id));
  return (
    <PageShell>
      <div data-testid="issue-detail-back">
        <IssueBackLink projectId={projectId} />
      </div>
      {error && !missing ? (
        <ShellInlineFault
          message={error.message}
          hint="Check the server, then reload."
        />
      ) : null}
      {isLoading ? <ShellLoadingState label="Loading issue…" /> : null}
      {missing && !isLoading ? (
        <ShellState
          tone="blocked"
          eyebrow="Missing"
          title="No issue with that id."
          detail={
            <ShellFaultDetail
              message={id}
              hint="Check the id, or pick the issue from the project tree."
            />
          }
        />
      ) : null}
    </PageShell>
  );
}

function IssueNotInProject({
  id,
  projectId,
}: {
  id: string;
  projectId: string;
}) {
  return (
    <ShellState
      tone="blocked"
      eyebrow="Missing"
      title="That issue lives elsewhere."
      detail={
        <ShellFaultDetail
          message={`${id} is not under ${projectId}`}
          hint="Open it from its own project, or check the id."
        />
      }
    />
  );
}

function useProjectCatalog(projectId: string): ProjectLabel[] {
  const { data } = useIssuesQuery();
  return useMemo(
    () => projectCatalogLabels(issuesById(data?.issues ?? []), projectId),
    [data?.issues, projectId],
  );
}

function EffortDetailRoute({
  projectId,
  effort,
}: {
  projectId: string;
  effort: EffortDetail;
}) {
  const catalog = useProjectCatalog(projectId);
  useTabTitle(tabTitleEntityName(effort.title, effort.id));
  const ideaUpload = useUploadIdeaFile(effort.id);
  const inProject = effort.partOf === projectId;
  const { rootProps } = useIssueDetailFileUpload(
    inProject && !effort.outline ? ideaUpload : undefined,
  );
  return (
    <PageShell {...rootProps}>
      <div data-testid="issue-detail-back">
        <IssueBackLink projectId={projectId} />
      </div>
      {!inProject ? (
        <IssueNotInProject id={effort.id} projectId={projectId} />
      ) : (
        <EffortPage
          effort={effort}
          catalog={catalog}
          ideaUpload={ideaUpload}
        />
      )}
    </PageShell>
  );
}

function IssueDetailLoaded({
  projectId,
  id,
  issue,
  error,
}: {
  projectId: string;
  id: string;
  issue: IssueDetail;
  error: Error | null;
}) {
  const { data: list } = useIssuesWithArchived(isArchived(issue));
  const { byId, missingIds, accept, reject } = useSupplementedById(
    [issue.id],
    issue,
    list?.issues,
    true,
  );

  const catalog = useMemo(
    () => projectCatalogLabels(byId, projectId),
    [byId, projectId],
  );

  const [searchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const detailTabs = useMemo(() => tabsForIssueDetail(issue), [issue]);
  const { boundShell, compactChannelChrome } = useIssueDetailShellFlags(
    issue,
    detailTabs,
    tabParam,
  );
  useTabTitle(
    tabTitleEntityName(issue.title, id),
    id === projectId
      ? projectHomeTitleSuffix(tabParam)
      : issueDetailTabTitleSuffix(tabParam, detailTabs),
  );

  const wrongProject =
    Boolean(list) && !issueBelongsToProject(id, projectId, byId);
  const backLink = <IssueBackLink projectId={projectId} />;

  const ancestorReads =
    missingIds.length > 0 ? (
      <MissingIssueRecords
        ids={missingIds}
        onRecord={accept}
        onMissing={reject}
      />
    ) : null;

  if (issue.kind === "review" && !wrongProject) {
    return <Navigate to={reviewIssuePath(projectId, issue.id)} replace />;
  }

  if (!wrongProject && supportsAttachments(issue.kind)) {
    return (
      <>
      {ancestorReads}
      <IssueDetailAttachable
        issue={issue}
        projectId={projectId}
        backLink={backLink}
        catalog={catalog}
        tabs={detailTabs}
        boundShell={boundShell}
        compactChannelChrome={compactChannelChrome}
      />
      </>
    );
  }

  return (
    <>
    {ancestorReads}
    <PageShell
      className={cn(
        boundShell && BOUNDED_DETAIL_SHELL_CLASS,
        compactChannelChrome && "gap-0 px-0 py-0",
      )}
    >
      {compactChannelChrome ? null : (
        <div data-testid="issue-detail-back">{backLink}</div>
      )}

      {error ? (
        <ShellInlineFault
          message={error.message}
          hint="Check the server, then reload."
        />
      ) : null}

      {wrongProject ? (
        <IssueNotInProject id={id} projectId={projectId} />
      ) : (
        <IssueDetailBody
          issue={issue}
          catalog={catalog}
          projectId={projectId}
          tabs={detailTabs}
          compactChannelChrome={compactChannelChrome}
        />
      )}
    </PageShell>
    </>
  );
}

export function IssueDetailPage() {
  const { projectId = "", id = "" } = useParams();
  const { data: issue, isLoading, error } = useIssueDetailQuery(id);

  if (!issue) {
    return (
      <DetailPending
        id={id}
        projectId={projectId}
        isLoading={isLoading}
        error={error}
      />
    );
  }
  if (isEffortDetail(issue)) {
    return <EffortDetailRoute projectId={projectId} effort={issue} />;
  }
  return (
    <IssueDetailLoaded
      projectId={projectId}
      id={id}
      issue={issue}
      error={error}
    />
  );
}
