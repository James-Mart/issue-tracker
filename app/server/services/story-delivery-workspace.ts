import { storyActionKindRefusal, storyVerbKindRefusal } from "../kind.js";
import { indexIssues } from "../resolve-merge-base.js";
import type { Issue } from "../schemas.js";
import { assertIssueNotEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { readAll } from "./issues.js";
import { projectContaining } from "./subtree.js";

type Story = Extract<Issue, { kind: "story" }>;

export interface LoadedStoryWorkspace<T> {
  story: Story;
  validated: T;
  projectId: string;
  workspace: string;
  issues: Issue[];
  byId: Map<string, Issue>;
  storiesById: Map<string, Story>;
}

/**
 * Load a Story by id, run Story-level validation, and resolve its containing
 * Project's workspace path from the already-loaded issue set.
 * `kindRefusalAction`, when set, replaces the CLI-shaped kind error.
 */
export function resolveStoryProjectWorkspace<T>(
  id: string,
  verb: string,
  validateStory: (story: Story) => T,
  options?: { kindRefusalAction?: string },
): LoadedStoryWorkspace<T> {
  assertIssueNotEffort(id);

  const { issues, problems } = readAll();
  const { byId, storiesById } = indexIssues(issues);
  const issue = byId.get(id);
  if (!issue) {
    const problem = problems.find((entry) => entry.id === id);
    if (problem) {
      throw new IssueError("validation", problem.message);
    }
    throw new IssueError("not_found", `unknown issue "${id}"`);
  }
  if (issue.kind !== "story") {
    const action = options?.kindRefusalAction;
    throw new IssueError(
      "validation",
      action
        ? storyActionKindRefusal(action, issue.kind, id)
        : storyVerbKindRefusal(verb, issue.kind, id),
    );
  }
  const validated = validateStory(issue);

  const projectId = projectContaining(issue, byId);
  const project = projectId ? byId.get(projectId) : undefined;
  if (project?.kind !== "project") {
    throw new IssueError(
      "validation",
      `story "${id}" has no containing Project`,
    );
  }
  if (!project.workspace) {
    throw new IssueError("validation", "Project workspace is not set");
  }
  return {
    story: issue,
    validated,
    projectId: project.id,
    workspace: project.workspace,
    issues,
    byId,
    storiesById,
  };
}
