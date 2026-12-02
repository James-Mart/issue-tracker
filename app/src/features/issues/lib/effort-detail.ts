import type { EffortDetail } from "@server/services/efforts";
import type { IssueDetail } from "@server/schemas";
import type { EffortArtifactPhrase } from "./effort-artifact-catalog";
import type { EffortLifecycle } from "./effort-lifecycle";
import type { RailNodeState } from "./rail-state";

/**
 * Effort and issue details share `GET /api/issues/:id`. Narrow before
 * reading issue-only fields.
 */
export function isEffortDetail(
  value: IssueDetail | EffortDetail,
): value is EffortDetail {
  return value.kind === "effort";
}

/** Every stage reads done or skipped and every unarchived root is merged. */
export function effortFinished(lifecycle: Pick<EffortLifecycle, "stages" | "merged">): boolean {
  return (
    lifecycle.merged &&
    lifecycle.stages.every((stage) => stage.state === "done" || stage.state === "skipped")
  );
}

/** Header status dot from the Effort's lifecycle. */
export function effortActivityState(
  lifecycle: Pick<EffortLifecycle, "activity" | "stages" | "merged">,
): RailNodeState {
  if (lifecycle.activity === "needsYou") return "needs-attention";
  if (lifecycle.activity === "running") return "in-flight";
  return effortFinished(lifecycle) ? "merged" : "ready";
}

export function effortArtifactPhrase(
  label: EffortArtifactPhrase,
  present: boolean,
): string {
  return present ? `has ${label}` : `no ${label}`;
}

/** Saved outline version, shown as `v3`. */
export function outlineVersionLabel(bodyVersion: number): string {
  return `v${bodyVersion}`;
}

/** Version cell. A version at the Effort's latest outline reads `v4 · latest`. */
export function linkedRootVersionLabel(version: number, latest: number): string {
  const label = outlineVersionLabel(version);
  return version === latest ? `${label} · latest` : label;
}
