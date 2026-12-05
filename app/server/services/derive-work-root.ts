import { leafTasksOf } from "../../src/features/issues/lib/derived.js";
import { outlineChannelForRole } from "../../src/features/issues/lib/outline-session-role.js";
import { progressOfTasks } from "../../src/features/issues/lib/tree-row-indexes.js";
import type { DerivedState, Issue } from "../schemas.js";
import {
  refuseIfChannelBusy,
  type BusyLookup,
} from "./conversations.js";
import { decomposerModels } from "./decomposer-models.js";
import { derive } from "./derive.js";
import { readEffort, writeEffort } from "./effort-store.js";
import { assertEmptyRequestBody } from "./empty-request-body.js";
import { refuseConflict } from "./errors.js";
import {
  assertWritesKeepIntegrity,
  commitIssueBatch,
  ensureMigrations,
  readAll,
  serialize,
} from "./issues.js";
import { requireNoPlacement } from "./placement-host.js";
import {
  archiveSupersededCoordinators,
  busyInAnyProcess,
  planSourceDeparture,
  requireActiveSource,
} from "./source-supersession.js";
import { assertStoreWritable } from "./store-read-only.js";
import { storiesInWorkRoot, storyIsOpen } from "./work-root-coverage.js";
import type { RootIssue } from "./work-root-record.js";
import {
  modelFamily,
  nextWorkRootName,
  requireEffortRoot,
  stampedWorkRoot,
} from "./work-roots.js";

type Story = Extract<Issue, { kind: "story" }>;

/** Body of `POST /roots/:rootId/derive`. Any field is refused. */
export function assertEmptyDeriveBody(body: unknown): void {
  assertEmptyRequestBody(body, "invalid derive body");
}

/**
 * A Story is finished when it has Tasks and every one is done, whatever its
 * pull request or review state.
 */
function storyIsFinished(story: Story, issues: Issue[]): boolean {
  const progress = progressOfTasks(leafTasksOf(story, issues), (task) => task.status);
  return progress !== undefined && progress.done === progress.total;
}

/**
 * Refuse a source that is archived, merged, or superseded by an unarchived
 * derived work root, or that holds no finished unmerged Story.
 */
function requireDerivableSource(
  source: RootIssue,
  issues: Issue[],
  derived: Record<string, DerivedState>,
): void {
  requireActiveSource(source, derived);
  const hasFinishedStory = storiesInWorkRoot(issues, source.id).some(
    (story) => storyIsOpen(story) && storyIsFinished(story, issues),
  );
  if (!hasFinishedStory) {
    refuseConflict(
      "no-finished-story",
      `work root "${source.id}" has no finished unmerged Story`,
    );
  }
}

/**
 * Derive an empty work root from `sourceRootId`, the active work root of
 * Effort `effortId`, and supersede that source, in one write. The derived
 * work root names its source, copies the source's merge base and merge
 * policy, and takes the Effort's next work root id with the primary
 * decomposer's model family. The source leaves the work queue and its idle
 * coordinator sessions are archived, which gives up its implementing slot;
 * its branches, worktrees, and pull requests stay as they are.
 *
 * Refused with a `conflict` naming the reason when the source is archived,
 * merged, or superseded, holds no finished unmerged Story, or has a live or
 * starting coordinator run, while any of the Effort's outline channels is
 * busy, and while a placement chain is stored. Resolves to the derived work
 * root's id.
 */
export function deriveWorkRoot(
  effortId: string,
  sourceRootId: string,
  sessions: BusyLookup,
): Promise<string> {
  return serialize(() => {
    assertStoreWritable();
    ensureMigrations();
    const effort = readEffort(effortId);
    const { issues } = readAll();
    const source = requireEffortRoot(issues, effortId, sourceRootId);
    const derived = derive(issues).byId;
    requireDerivableSource(source, issues, derived);

    const now = new Date().toISOString();
    const busy = busyInAnyProcess(sessions);
    const supersession = planSourceDeparture(source, issues, derived, now, busy);
    refuseIfChannelBusy(effort.id, outlineChannelForRole("decomposer"), busy);
    requireNoPlacement(effort.id, effort.placementChain);

    const { id, workRootCount } = nextWorkRootName(
      effort,
      issues,
      modelFamily(decomposerModels().primary),
    );
    const derivedRoot: RootIssue = {
      ...stampedWorkRoot(effort, id, issues, now, source),
      createdByDecomposition: true,
    };
    const writes = [
      ...supersession.writes,
      { issue: derivedRoot },
    ];
    assertWritesKeepIntegrity(writes, issues);

    archiveSupersededCoordinators(supersession);
    commitIssueBatch(writes, []);
    writeEffort({ ...effort, workRootCount });
    return derivedRoot.id;
  });
}
