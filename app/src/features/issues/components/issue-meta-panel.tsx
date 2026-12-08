import type { ReactNode } from "react";
import { useMemo } from "react";
import { useParams } from "react-router-dom";
import { CHIP_UNSET, FIELD_LABELS } from "@server/fields";
import { StoredModelIdLabel } from "@/components/stored-model-id-label";
import type {
  DerivedState,
  IssueDetail,
  IssuesResponse,
  ProjectLabel,
} from "@server/schemas";
import { isArchived } from "@server/services/archived-visibility";
import { type LabelAssignableIssue } from "../lib/project-labels";
import {
  overviewPropertyRows,
  type RootMergeSettingsPanel,
  type OverviewPropertyRowId,
} from "../lib/overview-property-panels";
import { useSupplementedById } from "../hooks/use-supplemented-by-id";
import type { IssueSupplement } from "../hooks/use-supplemented-by-id";
import { useIssuesWithArchived } from "../hooks/use-issues-with-archived";
import {
  IssueAttentionReasonField,
  IssueNeedsAttentionField,
} from "./issue-attention-fields";
import { IssueLockedField } from "./issue-locked-field";
import { IssueLink } from "./issue-link";
import { IssueAssignmentLabelsField } from "./issue-assignment-labels-field";
import { IssuePartOfField } from "./issue-part-of-field";
import { CompactMetaBlock, CompactMetaDivider } from "./compact-meta";
import {
  buildStoryGitStackModel,
  GitStackPanelInner,
  GitStackPanelStoryOverviewPart,
  type StoryGitStackModel,
} from "./git-stack-panel";
import { StoryWorktreeRowFromIssuesResponse } from "./story-worktree-row";
import {
  RootMergeSettingsRows,
  rootMergeSettingsFor,
} from "./issue-root-merge-settings";
import { MetaRow } from "./meta-row";

function isRenderableNode(
  node: ReactNode,
): node is Exclude<ReactNode, null | undefined | false> {
  return node != null && node !== false;
}

type MergeSettingsBundle = NonNullable<
  ReturnType<typeof rootMergeSettingsFor>
>;

type RowRenderContext = {
  mergeSettingsBundle?: MergeSettingsBundle;
  rootDerived?: DerivedState;
  gitData?: IssuesResponse;
  storyGitSupplement?: IssueSupplement;
  storyGitModel?: StoryGitStackModel;
  projectId?: string;
};

function renderIssueLinkRow(
  key: string,
  label: string,
  issueId: string,
  testId: string,
): ReactNode {
  return (
    <MetaRow
      key={key}
      label={label}
      value={
        <span data-testid={testId}>
          <IssueLink
            id={issueId}
            className="font-mono text-[13px] tabular-nums text-primary hover:underline"
          >
            {issueId}
          </IssueLink>
        </span>
      }
    />
  );
}

function renderOverviewPropertyRow(
  id: OverviewPropertyRowId,
  issue: IssueDetail,
  catalog: ProjectLabel[],
  gitPanel: "editable" | "fixed",
  ctx: RowRenderContext,
): ReactNode {
  switch (id) {
    case "partOf":
      return (
        <MetaRow
          key="partOf"
          label="Parent issue"
          value={
            <IssuePartOfField
              issue={issue as Extract<IssueDetail, { kind: "story" | "task" }>}
            />
          }
        />
      );
    case "model":
      if (issue.kind !== "task") return null;
      return (
        <MetaRow
          key="model"
          label={FIELD_LABELS.model}
          value={
            <span data-testid="task-model">
              {issue.resolvedModel ? (
                <StoredModelIdLabel
                  id={issue.resolvedModel}
                  className="text-[13px]"
                />
              ) : (
                CHIP_UNSET
              )}
            </span>
          }
        />
      );
    case "labels":
      return (
        <MetaRow
          key="labels"
          label={FIELD_LABELS.labels}
          value={
            <IssueAssignmentLabelsField
              issue={issue as LabelAssignableIssue}
              catalog={catalog}
            />
          }
        />
      );
    case "needsAttention":
      return (
        <MetaRow
          key="needsAttention"
          label={FIELD_LABELS.needsAttention}
          value={
            <IssueNeedsAttentionField
              issue={issue as Extract<
                IssueDetail,
                { kind: "root" | "story" | "task" }
              >}
            />
          }
        />
      );
    case "attentionReason":
      return (
        <MetaRow
          key="attentionReason"
          label={FIELD_LABELS.attentionReason}
          value={
            <IssueAttentionReasonField
              issue={issue as Extract<
                IssueDetail,
                { kind: "root" | "story" | "task" }
              >}
            />
          }
        />
      );
    case "locked":
      return (
        <MetaRow
          key="locked"
          label={FIELD_LABELS.locked}
          value={
            <IssueLockedField
              issue={issue as Extract<IssueDetail, { kind: "story" }>}
            />
          }
        />
      );
    case "copiedFrom":
      if (issue.kind !== "story" || !issue.copiedFrom) return null;
      return renderIssueLinkRow(
        "copiedFrom",
        FIELD_LABELS.copiedFrom,
        issue.copiedFrom,
        "story-copied-from",
      );
    case "source":
      if (issue.kind !== "root" || !issue.source) return null;
      return renderIssueLinkRow(
        "source",
        FIELD_LABELS.source,
        issue.source,
        "root-source",
      );
    case "supersededBy":
      if (issue.kind !== "root" || !ctx.rootDerived?.supersededBy) return null;
      return renderIssueLinkRow(
        "supersededBy",
        FIELD_LABELS.supersededBy,
        ctx.rootDerived.supersededBy,
        "root-superseded-by",
      );
    case "mergeSettings": {
      const bundle = ctx.mergeSettingsBundle;
      if (!bundle) return null;
      return (
        <RootMergeSettingsRows
          key="merge-settings"
          issue={issue as Extract<IssueDetail, { kind: "root" }>}
          {...bundle}
        />
      );
    }
    case "git": {
      const data = ctx.gitData;
      if (!data) return null;
      if (issue.kind === "story") {
        const supplement = ctx.storyGitSupplement;
        const model = ctx.storyGitModel;
        const projectId = ctx.projectId;
        if (!supplement || !model || !projectId) return null;
        return (
          <GitStackPanelStoryOverviewPart
            key={`git-${gitPanel}`}
            issue={issue}
            panel={gitPanel}
            supplement={supplement}
            model={model}
            worktreeRow={
              gitPanel === "fixed" ? (
                <StoryWorktreeRowFromIssuesResponse
                  issue={issue}
                  projectId={projectId}
                  supplement={supplement}
                  data={data}
                />
              ) : undefined
            }
          />
        );
      }
      return (
        <GitStackPanelInner
          key={`git-${gitPanel}`}
          issue={issue}
          data={data}
          panel={gitPanel}
        />
      );
    }
    default: {
      const _exhaustive: never = id;
      return _exhaustive;
    }
  }
}

function IssueMetaPanelSections({
  issue,
  catalog,
  editableIds,
  fixedIds,
  ctx,
}: {
  issue: IssueDetail;
  catalog: ProjectLabel[];
  editableIds: OverviewPropertyRowId[];
  fixedIds: OverviewPropertyRowId[];
  ctx: RowRenderContext;
}) {
  const editableRows = editableIds
    .map((id) => renderOverviewPropertyRow(id, issue, catalog, "editable", ctx))
    .filter(isRenderableNode);
  const fixedRows = fixedIds
    .map((id) => renderOverviewPropertyRow(id, issue, catalog, "fixed", ctx))
    .filter(isRenderableNode);

  if (editableRows.length === 0 && fixedRows.length === 0) {
    return null;
  }

  const showDivider = editableRows.length > 0 && fixedRows.length > 0;

  return (
    <CompactMetaBlock dataRegion="meta-scalars">
      {editableRows}
      {showDivider ? <CompactMetaDivider /> : null}
      {fixedRows}
    </CompactMetaBlock>
  );
}

function RootIssueMetaPanelLoaded({
  issue,
  catalog,
  data,
}: {
  issue: Extract<IssueDetail, { kind: "root" }>;
  catalog: ProjectLabel[];
  data: IssuesResponse;
}) {
  const { rootMerge, mergeSettingsBundle } = useMemo(() => {
    const settings = rootMergeSettingsFor(issue, data);
    if (!settings) {
      return {
        rootMerge: "omit" as RootMergeSettingsPanel,
        mergeSettingsBundle: undefined as MergeSettingsBundle | undefined,
      };
    }
    return {
      rootMerge: (settings.lock.locked ? "fixed" : "editable") as RootMergeSettingsPanel,
      mergeSettingsBundle: settings,
    };
  }, [issue, data]);

  const rootDerived = data.derived[issue.id];
  const { editable: editableIds, fixed: fixedIds } = overviewPropertyRows(
    issue,
    rootMerge,
    rootDerived,
  );

  return (
    <IssueMetaPanelSections
      issue={issue}
      catalog={catalog}
      editableIds={editableIds}
      fixedIds={fixedIds}
      ctx={{ mergeSettingsBundle, rootDerived }}
    />
  );
}

function RootIssueMetaPanelBody({
  issue,
  catalog,
}: {
  issue: Extract<IssueDetail, { kind: "root" }>;
  catalog: ProjectLabel[];
}) {
  const { data } = useIssuesWithArchived(isArchived(issue));
  if (!data) return null;
  return (
    <RootIssueMetaPanelLoaded issue={issue} catalog={catalog} data={data} />
  );
}

function StoryIssueMetaPanelLoaded({
  issue,
  catalog,
  data,
}: {
  issue: Extract<IssueDetail, { kind: "story" }>;
  catalog: ProjectLabel[];
  data: IssuesResponse;
}) {
  const { projectId = "" } = useParams();
  const chainIds = issue.stackedOn ? [issue.stackedOn] : [];
  const storyGitSupplement = useSupplementedById(chainIds, issue, data.issues);
  const storyGitModel = useMemo(
    () => buildStoryGitStackModel(issue, data, projectId),
    [issue, data, projectId],
  );

  const { editable: editableIds, fixed: fixedIds } = overviewPropertyRows(
    issue,
    "omit",
  );

  return (
    <IssueMetaPanelSections
      issue={issue}
      catalog={catalog}
      editableIds={editableIds}
      fixedIds={fixedIds}
      ctx={{
        gitData: data,
        storyGitSupplement,
        storyGitModel,
        projectId,
      }}
    />
  );
}

function StoryIssueMetaPanelBody({
  issue,
  catalog,
}: {
  issue: Extract<IssueDetail, { kind: "story" }>;
  catalog: ProjectLabel[];
}) {
  const { data } = useIssuesWithArchived(isArchived(issue));
  if (!data) return null;
  return (
    <StoryIssueMetaPanelLoaded issue={issue} catalog={catalog} data={data} />
  );
}

function TaskIssueMetaPanelBody({
  issue,
  catalog,
}: {
  issue: Extract<IssueDetail, { kind: "task" }>;
  catalog: ProjectLabel[];
}) {
  const { data } = useIssuesWithArchived(isArchived(issue));
  if (!data) return null;

  const { editable: editableIds, fixed: fixedIds } = overviewPropertyRows(
    issue,
    "omit",
  );

  return (
    <IssueMetaPanelSections
      issue={issue}
      catalog={catalog}
      editableIds={editableIds}
      fixedIds={fixedIds}
      ctx={{ gitData: data }}
    />
  );
}

function StoryTaskIssueMetaPanelBody({
  issue,
  catalog,
}: {
  issue: Extract<IssueDetail, { kind: "story" | "task" }>;
  catalog: ProjectLabel[];
}) {
  if (issue.kind === "story") {
    return <StoryIssueMetaPanelBody issue={issue} catalog={catalog} />;
  }
  return <TaskIssueMetaPanelBody issue={issue} catalog={catalog} />;
}

/**
 * Detail Overview properties: editable rows first, fixed rows after (hairline when both).
 */
export function IssueMetaPanel({
  issue,
  catalog = [],
}: {
  issue: IssueDetail;
  catalog?: ProjectLabel[];
}) {
  if (issue.kind === "root") {
    return <RootIssueMetaPanelBody issue={issue} catalog={catalog} />;
  }

  if (issue.kind === "story" || issue.kind === "task") {
    return <StoryTaskIssueMetaPanelBody issue={issue} catalog={catalog} />;
  }

  const { editable: editableIds, fixed: fixedIds } = overviewPropertyRows(
    issue,
    "omit",
  );

  return (
    <IssueMetaPanelSections
      issue={issue}
      catalog={catalog}
      editableIds={editableIds}
      fixedIds={fixedIds}
      ctx={{}}
    />
  );
}
