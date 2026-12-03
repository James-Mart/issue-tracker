import { isAvailableModelKey, readDiscriminator } from "../discriminator.js";
import { IssueError } from "./errors.js";
import { readIssueOrThrow } from "./issues.js";
import type { ModelKey } from "./model-selection.js";
import {
  locateTaskModel,
  type TaskIssue,
  type TaskModelSource,
} from "./task-model-source.js";

/** The role whose model follows the Task it is spawned for. */
export const IMPLEMENTOR_ROLE = "issue-tracker-implementor";

/** Resolution refused; the message names what to fix. */
export class ModelResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelResolutionError";
  }
}

/**
 * The model a Task's implementor runs on: its `model` pin, otherwise the
 * `implement` cell at its scores. Reads the Task and `discriminator.json` on
 * every call. Throws {@link ModelResolutionError} when an unpinned Task lacks a
 * score or the resolved key is unavailable.
 */
export function resolveTaskModel(taskId: string): ModelKey {
  const issue = readIssueOrThrow(taskId);
  if (issue.kind !== "task") {
    throw new IssueError("validation", `issue "${taskId}" is not a task`);
  }
  return modelForTask(issue);
}

/**
 * The model a spawn runs on instead of its role's frontmatter pin: an
 * {@link IMPLEMENTOR_ROLE} spawned for a Task runs on that Task's resolved
 * model. Returns undefined when the role keeps its pin. Throws
 * {@link ModelResolutionError} when the Task's model cannot be resolved.
 */
export function resolveSpawnModel(role: string, issueId?: string): ModelKey | undefined {
  if (role !== IMPLEMENTOR_ROLE || issueId === undefined) return undefined;
  const issue = readIssueOrThrow(issueId);
  return issue.kind === "task" ? modelForTask(issue) : undefined;
}

function modelForTask(task: TaskIssue): ModelKey {
  const source = locateTaskModel(task, readDiscriminator().implement);
  if (source.from === "unscored") {
    throw new ModelResolutionError(
      `Task "${task.id}" has no model pin and no ${source.missing.join(" or ")} score`,
    );
  }
  if (!isAvailableModelKey(source.key)) {
    throw new ModelResolutionError(unavailableMessage(task.id, source));
  }
  return source.key;
}

function unavailableMessage(
  taskId: string,
  source: Exclude<TaskModelSource, { from: "unscored" }>,
): string {
  if (source.from === "pin") {
    return `Task "${taskId}" model pin "${source.key}" is unavailable`;
  }
  return `Task "${taskId}": implement cell judgment=${source.judgment} verificationDifficulty=${source.verificationDifficulty} holds unavailable model "${source.key}"`;
}
