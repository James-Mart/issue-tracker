import { isAvailableModelKey, readDiscriminator } from "../discriminator.js";
import { IssueError } from "./errors.js";
import { readIssueOrThrow } from "./issues.js";
import { locateTaskModel, type TaskModelSource } from "./task-model-source.js";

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
export function resolveTaskModel(taskId: string): string {
  const issue = readIssueOrThrow(taskId);
  if (issue.kind !== "task") {
    throw new IssueError("validation", `issue "${taskId}" is not a task`);
  }
  const source = locateTaskModel(issue, readDiscriminator().implement);
  if (source.from === "unscored") {
    throw new ModelResolutionError(
      `Task "${taskId}" has no model pin and no ${source.missing.join(" or ")} score`,
    );
  }
  if (!isAvailableModelKey(source.key)) {
    throw new ModelResolutionError(unavailableMessage(taskId, source));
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
