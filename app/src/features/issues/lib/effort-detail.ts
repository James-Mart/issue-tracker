import type { EffortDetail } from "@server/services/efforts";
import type { IssueDetail } from "@server/schemas";
import type { EffortArtifactPhrase } from "./effort-artifact-catalog";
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

/** True while any of the Effort's agent channels has a live run. */
export function effortHasLiveChannelRun(
  sessions: readonly { activeRun: boolean }[],
): boolean {
  return sessions.some((session) => session.activeRun);
}

/**
 * Header status dot. Attention outranks a live channel run; otherwise the
 * Effort is ready.
 */
export function effortActivityState(
  effort: { needsAttention: boolean },
  sessions: readonly { activeRun: boolean }[],
): RailNodeState {
  if (effort.needsAttention) return "needs-attention";
  if (effortHasLiveChannelRun(sessions)) return "in-flight";
  return "ready";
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
