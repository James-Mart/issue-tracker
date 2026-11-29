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

export function redecomposeAnchorId(
  roots: readonly { id: string; archived: boolean }[],
): string {
  const first = roots[0];
  if (first === undefined) {
    throw new Error("redecompose anchor needs a work root");
  }
  let anchor = first.id;
  for (const root of roots) {
    if (!root.archived) anchor = root.id;
  }
  return anchor;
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

export function rootIsFinished(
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
  for (const root of roots) {
    if (!rootIsFinished(root, derived[root.id])) return undefined;
    const covered = coveredOutlineVersion(storiesInRoot(issues, root.id));
    if (covered !== undefined && covered >= latest) return undefined;
  }
  return redecomposeAnchorId(roots);
}

/**
 * Ready to decompose on the Effort channel. No roots is a first decompose.
 * Otherwise every root must be merged or archived and behind the latest
 * outline; `from` is the newest version one of those roots covers.
 */
export function effortChannelDecompose(
  effort: { concludedAt?: string; outOfBand?: boolean },
  latest: number | undefined,
  roots: readonly RootRecord[],
  issues: readonly IssueRecord[],
  derived: Record<string, DerivedState>,
): { ready: boolean; from?: number } {
  if (
    effort.concludedAt === undefined ||
    effort.outOfBand === true ||
    latest === undefined
  ) {
    return { ready: false };
  }
  if (roots.length === 0) return { ready: true };
  if (redecomposeRootId(roots, issues, derived, latest) === undefined) {
    return { ready: false };
  }
  let from: number | undefined;
  for (const root of roots) {
    const covered = coveredOutlineVersion(storiesInRoot(issues, root.id));
    if (covered === undefined) continue;
    from = from === undefined ? covered : Math.max(from, covered);
  }
  return { ready: true, ...(from !== undefined ? { from } : {}) };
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
