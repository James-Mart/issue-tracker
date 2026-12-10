import { createHash, randomUUID } from "crypto";
import { issuesDir } from "../config.js";
import { readDiscriminator } from "../discriminator.js";
import type { Problem } from "../schemas.js";
import type { ArchivedListQuery } from "./archived-list.js";
import type { OverlayFacts } from "./implementing-status.js";
import { readCommentProblems, readMigratedSnapshot } from "./issues.js";
import { storeChangeCount, watchedStoreDir } from "./store-changes.js";

// Change counts and snapshot versions restart with the process.
const processTag = randomUUID();
const commentProblemsIds = new WeakMap<readonly Problem[], number>();
let nextCommentProblemsId = 1;

// Comment problems change without bumping the snapshot version.
function commentProblemsId(problems: readonly Problem[]): number {
  let id = commentProblemsIds.get(problems);
  if (id === undefined) {
    id = nextCommentProblemsId++;
    commentProblemsIds.set(problems, id);
  }
  return id;
}

function overlayFingerprint({
  liveRuns,
  implementingSessions,
  openImplementing,
}: OverlayFacts): string {
  return JSON.stringify([liveRuns, [...implementingSessions], [...openImplementing]]);
}

/**
 * A weak validator for `GET /api/issues` that changes whenever `list()` could,
 * computed without deriving the list. Undefined while no watcher covers the
 * store: Effort outline files feed `derive` and only a watcher counts their
 * changes.
 */
export function listTag(
  overlay: OverlayFacts,
  archived: ArchivedListQuery | undefined,
): string | undefined {
  if (watchedStoreDir() !== issuesDir) return undefined;
  const snapshot = readMigratedSnapshot();
  const digest = createHash("sha1")
    .update(
      [
        processTag,
        storeChangeCount(),
        snapshot.version,
        commentProblemsId(readCommentProblems()),
        archived ?? "",
      ].join("\0"),
    )
    .update(overlayFingerprint(overlay))
    .update(JSON.stringify(readDiscriminator().implement))
    .digest("base64url");
  return `W/"${digest}"`;
}
