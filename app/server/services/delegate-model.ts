import { PLANNER_ROLE, resolvePlannerModelTarget } from "./effort-model.js";
import { tryResolvePin, type ResolvedPin } from "./model-pins.js";
import { readRoleModelPin } from "./role-bodies.js";
import { IMPLEMENTOR_ROLE, resolveTaskModelTarget } from "./task-model.js";

export type DelegateRunModel =
  | ({ ok: true } & ResolvedPin)
  | {
      ok: false;
      failureClass: "model-unavailable";
      isRetryable: false;
      message: string;
    };

type ModelTarget = {
  key: string;
  prefix?: string;
};

function resolveTarget(
  role: string,
  issueId: string | undefined,
  agentsDir?: string,
): ModelTarget {
  if (issueId !== undefined) {
    if (role === IMPLEMENTOR_ROLE) {
      const target = resolveTaskModelTarget(issueId);
      if (target !== undefined) return target;
    } else if (role === PLANNER_ROLE) {
      const target = resolvePlannerModelTarget(issueId);
      if (target !== undefined) return target;
    }
  }
  return { key: readRoleModelPin(role, agentsDir) };
}

/**
 * The pin id and full SDK selection a delegation runs on, or a runtime
 * `model-unavailable` failure when the target pin (Task model, Effort plan
 * cell, or role frontmatter pin) is not runnable. Caller errors such as
 * missing Task/Effort scores still throw.
 */
export function resolveDelegateModel(
  role: string,
  issueId: string | undefined,
  agentsDir?: string,
): DelegateRunModel {
  const target = resolveTarget(role, issueId, agentsDir);
  const resolved = tryResolvePin(target.key);
  if (!resolved.ok) {
    const detail = target.prefix
      ? resolved.error.withPrefix(target.prefix).message
      : resolved.error.message;
    return {
      ok: false,
      failureClass: "model-unavailable",
      isRetryable: false,
      message: `Can't delegate to "${role}": ${detail}. Fix the pin or model mapping in settings.`,
    };
  }
  return { ok: true, pinId: resolved.pinId, selection: resolved.selection };
}
