import type { DerivedState, IssueRecord } from "@server/schemas";
import { workRootIsActive } from "./derived";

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

/**
 * The roots ready to decompose weighs: every root but an archived one that
 * holds no Story, such as the work root of a discarded decomposition.
 */
export function rootsCountedForDecompose<Root extends { id: string; archived: boolean }>(
  roots: readonly Root[],
  issues: readonly { kind: string; partOf?: string }[],
): Root[] {
  const archivedIds = new Set(roots.filter((root) => root.archived).map((root) => root.id));
  if (archivedIds.size === 0) return [...roots];
  const holdingStories = new Set<string>();
  for (const issue of issues) {
    if (issue.kind === "story" && issue.partOf && archivedIds.has(issue.partOf)) {
      holdingStories.add(issue.partOf);
    }
  }
  return roots.filter((root) => !root.archived || holdingStories.has(root.id));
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

/**
 * Root id to post for Redecompose. No root may be active, and the latest
 * outline must be ahead of each root's coverage. The server anchors the new
 * root on that id; the last non-archived root wins.
 */
export function redecomposeRootId(
  roots: readonly RootRecord[],
  issues: readonly IssueRecord[],
  derived: Record<string, DerivedState>,
  latest: number | undefined,
): string | undefined {
  if (latest === undefined || roots.length === 0) return undefined;
  for (const root of roots) {
    if (workRootIsActive(root, derived[root.id])) return undefined;
    const covered = coveredOutlineVersion(storiesInRoot(issues, root.id));
    if (covered !== undefined && covered >= latest) return undefined;
  }
  return redecomposeAnchorId(roots);
}

/**
 * Ready to decompose on the Effort channel, over the roots
 * `rootsCountedForDecompose` weighs. No such roots is a first decompose
 * (`first`). Otherwise it is a Redecompose: no root may be active, and every
 * root must be behind the latest outline; `from` is the newest version one
 * of those roots covers.
 */
export function effortChannelDecompose(
  effort: { concludedAt?: string; outOfBand?: boolean },
  latest: number | undefined,
  effortRoots: readonly RootRecord[],
  issues: readonly IssueRecord[],
  derived: Record<string, DerivedState>,
): { ready: false } | { ready: true; first: boolean; from?: number } {
  const roots = rootsCountedForDecompose(effortRoots, issues);
  if (
    effort.concludedAt === undefined ||
    effort.outOfBand === true ||
    latest === undefined
  ) {
    return { ready: false };
  }
  if (roots.length === 0) return { ready: true, first: true };
  if (redecomposeRootId(roots, issues, derived, latest) === undefined) {
    return { ready: false };
  }
  let from: number | undefined;
  for (const root of roots) {
    const covered = coveredOutlineVersion(storiesInRoot(issues, root.id));
    if (covered === undefined) continue;
    from = from === undefined ? covered : Math.max(from, covered);
  }
  return { ready: true, first: false, ...(from !== undefined ? { from } : {}) };
}
