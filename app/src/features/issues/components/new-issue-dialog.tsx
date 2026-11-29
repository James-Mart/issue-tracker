import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FIELD_LABELS } from "@server/fields";
import { PARENT_KINDS } from "@server/issue-constants";
import type { IssueKind } from "@server/schemas";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogField,
  DialogFields,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCreateEffort, useCreateIssue } from "../api/mutations";
import { useIssuesQuery } from "../api/queries";
import { useRouteProjectId } from "../hooks/use-route-project-id";
import { issuesById, projectIdOf } from "../lib/build-tree";
import {
  type IssueBackLocationState,
  issueBackNavigateState,
} from "../lib/issue-back";
import { issuePath } from "../lib/links";
import { useIssueUiStore, type NewIssueKind } from "../store/use-issue-ui-store";
import { KIND_LABEL } from "../lib/kind";
import { PartOfTargetSelect } from "./part-of-target-select";

// Projects are created from the sidebar, reviews from code review, and work
// roots by placing an Effort's outline, not this dialog.
const SELECTABLE_KINDS: readonly NewIssueKind[] = ["effort", "story", "task"];

function kindLabel(kind: NewIssueKind): string {
  return kind === "effort" ? "Effort" : KIND_LABEL[kind];
}

function parentKindsFor(kind: NewIssueKind): readonly IssueKind[] {
  return kind === "effort" ? ["project"] : PARENT_KINDS[kind];
}

function descriptionFor(kind: NewIssueKind): string {
  switch (kind) {
    case "effort":
      return "Name the effort and capture it under this project.";
    case "story":
      return "Add a Story under a work root.";
    case "task":
      return "Add a Task under its Story.";
  }
}

export function NewIssueDialog() {
  const navigate = useNavigate();
  const location = useLocation();
  const routeProjectId = useRouteProjectId();
  const target = useIssueUiStore((s) => s.newIssue);
  const closeNew = useIssueUiStore((s) => s.closeNew);
  const { data } = useIssuesQuery();
  const createIssue = useCreateIssue();
  const createEffort = useCreateEffort();
  const byId = useMemo(
    () => issuesById(data?.issues ?? []),
    [data?.issues],
  );

  const [kind, setKind] = useState<NewIssueKind>("effort");
  const [title, setTitle] = useState("");
  const [parent, setParent] = useState<string>("");
  const [stackedOn, setStackedOn] = useState<string>("");

  const kindLocked = Boolean(target?.presetKind);
  const parentLocked = Boolean(target?.presetParent);

  useEffect(() => {
    if (!target) return;
    setKind(target.presetKind ?? "effort");
    setParent(target.presetParent ?? "");
    setStackedOn(target.presetStackedOn ?? "");
    setTitle("");
  }, [target]);

  const parentKinds = parentKindsFor(kind);
  const parentOptions = useMemo(
    () =>
      (data?.issues ?? []).filter(
        (issue) =>
          parentKinds.includes(issue.kind) &&
          (!routeProjectId || projectIdOf(issue.id, byId) === routeProjectId),
      ),
    [byId, data?.issues, parentKinds, routeProjectId],
  );

  const needsParent = parentKinds.length > 0;
  const parentKindLabel = parentKinds.map((k) => KIND_LABEL[k]).join(" / ");
  const canSubmit =
    title.trim().length > 0 &&
    (!needsParent || parent.length > 0) &&
    !createIssue.isPending &&
    !createEffort.isPending;

  const openCreated = (projectId: string | undefined, id: string) => {
    if (projectId) {
      const navigateState = issueBackNavigateState(
        location.pathname,
        location.search,
        (location.state as IssueBackLocationState | null)?.issueBackStack,
      );
      navigate(
        issuePath(projectId, id),
        navigateState ? { state: navigateState } : undefined,
      );
    }
    closeNew();
  };

  const submit = () => {
    if (!canSubmit) return;
    if (kind === "effort") {
      createEffort.mutate(
        { title: title.trim(), partOf: parent },
        { onSuccess: ({ id }) => openCreated(parent, id) },
      );
      return;
    }
    createIssue.mutate(
      {
        kind,
        title: title.trim(),
        partOf: needsParent ? parent : undefined,
        stackedOn: stackedOn || undefined,
      },
      {
        onSuccess: (issue) => {
          const withNew = new Map(byId);
          withNew.set(issue.id, issue);
          openCreated(projectIdOf(issue.id, withNew) ?? routeProjectId, issue.id);
        },
      },
    );
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && closeNew()}>
      <DialogContent data-testid="new-issue-dialog">
        <DialogHeader>
          <DialogTitle>New {kindLabel(kind).toLowerCase()}</DialogTitle>
          <DialogDescription>{descriptionFor(kind)}</DialogDescription>
        </DialogHeader>

        <DialogFields>
          {!kindLocked ? (
            <DialogField>
              <Label>Kind</Label>
              <Select
                value={kind}
                onValueChange={(v) => {
                  setKind(v as NewIssueKind);
                  setParent("");
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SELECTABLE_KINDS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {kindLabel(option)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </DialogField>
          ) : null}

          <DialogField>
            <Label htmlFor="new-issue-title">{FIELD_LABELS.title}</Label>
            <Input
              id="new-issue-title"
              value={title}
              autoFocus
              placeholder={`Name the ${kindLabel(kind).toLowerCase()}`}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
          </DialogField>

          {needsParent && !parentLocked ? (
            <DialogField>
              <Label>
                {FIELD_LABELS.partOf} ({parentKindLabel})
              </Label>
              <PartOfTargetSelect
                value={parent}
                onValueChange={setParent}
                options={parentOptions}
                placeholder={`Select a ${parentKindLabel.toLowerCase()}`}
              />
            </DialogField>
          ) : null}

          {parentLocked ? (
            <p className="text-xs text-muted-foreground">
              {FIELD_LABELS.partOf}{" "}
              <span className="font-mono">{parent}</span>
            </p>
          ) : null}

          {target?.presetStackedOn ? (
            <p className="text-xs text-muted-foreground">
              {FIELD_LABELS.stackedOn}{" "}
              <span className="font-mono">{stackedOn}</span>
            </p>
          ) : null}
        </DialogFields>

        <DialogFooter>
          <Button onClick={() => closeNew()}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!canSubmit}>
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
