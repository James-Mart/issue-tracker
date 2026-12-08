import { readDiscriminator } from "../discriminator.js";
import { IssueError, ModelResolutionError } from "./errors.js";
import { readIssueOrThrow } from "./issues.js";
import { resolveLivePinId } from "./model-pins.js";
import {
  locateTaskModel,
  type TaskIssue,
  type TaskModelSource,
} from "./task-model-source.js";

/** The role whose model follows the Task it is spawned for. */
export const IMPLEMENTOR_ROLE = "issue-tracker-implementor";

/**
 * Stored pin id and context prefix for a Task's model, or undefined when
 * `issueId` is not a Task. Throws {@link ModelResolutionError} when an
 * unpinned Task lacks a score.
 */
export function resolveTaskModelTarget(
  issueId: string,
): { key: string; prefix: string } | undefined {
  const issue = readIssueOrThrow(issueId);
  if (issue.kind !== "task") return undefined;
  return requireTaskModelTarget(issue);
}

/**
 * The live pin id a Task's implementor runs on: its `model` pin, otherwise the
 * `implement` cell at its scores. Reads the Task and `discriminator.json` on
 * every call. Throws {@link ModelResolutionError} when an unpinned Task lacks a
 * score, or {@link PinResolutionError} when the resolved value is not a
 * runnable pin.
 */
export function resolveTaskModel(taskId: string): string {
  const issue = readIssueOrThrow(taskId);
  if (issue.kind !== "task") {
    throw new IssueError("validation", `issue "${taskId}" is not a task`);
  }
  const target = requireTaskModelTarget(issue);
  return resolveLivePinId(target.key, target.prefix);
}

function requireTaskModelTarget(task: TaskIssue): { key: string; prefix: string } {
  const source = locateTaskModel(task, readDiscriminator().implement);
  if (source.from === "unscored") {
    throw new ModelResolutionError(
      `Task "${task.id}" has no model pin and no ${source.missing.join(" or ")} score`,
    );
  }
  return {
    key: source.key,
    prefix: targetPrefix(task.id, source),
  };
}

function targetPrefix(
  taskId: string,
  source: Exclude<TaskModelSource, { from: "unscored" }>,
): string {
  if (source.from === "pin") {
    return `Task "${taskId}"`;
  }
  return `Task "${taskId}" (implement cell judgment=${source.judgment} verificationDifficulty=${source.verificationDifficulty})`;
}
