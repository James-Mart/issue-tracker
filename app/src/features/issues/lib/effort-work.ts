import type { DerivedState, IssueRecord } from "@server/schemas";

type RootRecord = Extract<IssueRecord, { kind: "root" }>;
type StoryRecord = Extract<IssueRecord, { kind: "story" }>;

/** Work roots of one Effort, in stored order. */
export function rootsOfEffort(
  issues: readonly IssueRecord[],
  effortId: string,
): RootRecord[] {
  return issues
    .filter(
      (issue): issue is RootRecord =>
        issue.kind === "root" && issue.effort === effortId,
    )
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function storiesInRoot(
  issues: readonly IssueRecord[],
  rootId: string,
): StoryRecord[] {
  return issues.filter(
    (issue): issue is StoryRecord =>
      issue.kind === "story" && issue.partOf === rootId,
  );
}

/** Newest outline version any Story in the root covers. */
export function coveredOutlineVersion(
  stories: readonly { coversOutlineVersion?: number }[],
): number | undefined {
  let newest: number | undefined;
  for (const story of stories) {
    const stamp = story.coversOutlineVersion;
    if (stamp === undefined) continue;
    if (newest === undefined || stamp > newest) newest = stamp;
  }
  return newest;
}

function rootIsFinished(
  root: RootRecord,
  derived: DerivedState | undefined,
): boolean {
  return root.archived || derived?.merged === true;
}

/**
 * Root id to post for Redecompose. Every root must be merged or archived,
 * and the latest outline must be ahead of each root's coverage. The server
 * anchors the new root on that id; the last non-archived root wins.
 */
export function redecomposeRootId(
  roots: readonly RootRecord[],
  issues: readonly IssueRecord[],
  derived: Record<string, DerivedState>,
  latest: number | undefined,
): string | undefined {
  if (latest === undefined || roots.length === 0) return undefined;
  let anchor: string | undefined;
  for (const root of roots) {
    if (!rootIsFinished(root, derived[root.id])) return undefined;
    const covered = coveredOutlineVersion(storiesInRoot(issues, root.id));
    if (covered !== undefined && covered >= latest) return undefined;
    if (!root.archived) anchor = root.id;
    else anchor ??= root.id;
  }
  return anchor;
}

/**
 * Update and Reconcile only apply to an open root that is behind the
 * published outline. A held draft or a placement already running does not.
 */
export function rootCanUpdate(
  root: RootRecord,
  derived: DerivedState | undefined,
  held: boolean,
): boolean {
  if (held || root.archived || derived?.merged === true) return false;
  return derived?.behind === true;
}
