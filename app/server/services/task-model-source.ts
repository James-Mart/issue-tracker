import { isAvailableModelKey } from "../discriminator.js";
import type { DiscriminatorMatrices, ImplementLevel } from "../schemas/discriminator.js";
import type { Issue, IssuePatch, IssueRecord } from "../schemas.js";
import { IssueError } from "./errors.js";

export type TaskIssue = Extract<Issue, { kind: "task" }>;
type ImplementMatrix = DiscriminatorMatrices["implement"];
type TaskScore = "judgment" | "verificationDifficulty";

/** Where a Task's model comes from: its pin, its `implement` cell, or nowhere yet. */
export type TaskModelSource =
  | { from: "pin"; key: string }
  | {
      from: "cell";
      judgment: ImplementLevel;
      verificationDifficulty: ImplementLevel;
      key: string;
    }
  | { from: "unscored"; missing: TaskScore[] };

export function locateTaskModel(task: TaskIssue, implement: ImplementMatrix): TaskModelSource {
  if (task.model !== undefined) return { from: "pin", key: task.model };
  const { judgment, verificationDifficulty } = task;
  if (judgment === undefined || verificationDifficulty === undefined) {
    const missing: TaskScore[] = [];
    if (judgment === undefined) missing.push("judgment");
    if (verificationDifficulty === undefined) missing.push("verificationDifficulty");
    return { from: "unscored", missing };
  }
  return {
    from: "cell",
    judgment,
    verificationDifficulty,
    key: implement[judgment][verificationDifficulty],
  };
}

/** An issue as responses carry it: a Task gains `resolvedModel` when it has one. */
export function toIssueRecord(issue: Issue, implement: ImplementMatrix): IssueRecord {
  if (issue.kind !== "task") return issue;
  const source = locateTaskModel(issue, implement);
  return source.from === "unscored" ? issue : { ...issue, resolvedModel: source.key };
}

/** Refuse a `model` write whose key is neither a pin name nor a catalog id. */
export function validateTaskModelPatch(patch: IssuePatch): void {
  if (typeof patch.model === "string" && !isAvailableModelKey(patch.model)) {
    throw new IssueError("validation", `unavailable model "${patch.model}"`);
  }
}
