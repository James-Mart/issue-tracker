import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { issuesDir } from "../config.js";
import { formatZodError } from "../schemas.js";
import { persistConversationMeta } from "./conversation-meta-index.js";
import { retargetDelegationIssues } from "./delegation-index.js";
import { retargetDelegationIssueIds } from "./delegation-log.js";
import {
  effortMigrationPlanSchema,
  planEffortMigration,
  type EffortMigrationPlan,
  type MigrationStep,
} from "./effort-migration-plan.js";
import { IssueError } from "./errors.js";
import { ensureMigrations } from "./issues.js";
import { replaceFileAtomically, withIssuesStoreLock } from "./issues-store-lock.js";
import { refusesStoreWrites } from "./store-read-only.js";

const MIGRATION_FLAG = ".efforts-migrated";
// The planned steps, written before the first of them runs so an interrupted
// boot resumes the same plan instead of planning from a half-regrouped store.
const JOURNAL = ".efforts-migration.json";

function storePath(path: string): string {
  return join(issuesDir, path);
}

function withParentDir(path: string): string {
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

function readJournal(): EffortMigrationPlan {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(storePath(JOURNAL), "utf8"));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new IssueError("validation", `invalid ${JOURNAL}: ${detail}`);
  }
  const parsed = effortMigrationPlanSchema.safeParse(raw);
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, `invalid ${JOURNAL}`));
  }
  return parsed.data;
}

function journaledPlan(): EffortMigrationPlan {
  if (existsSync(storePath(JOURNAL))) return readJournal();
  const plan = planEffortMigration();
  replaceFileAtomically(storePath(JOURNAL), JSON.stringify(plan));
  return plan;
}

/** Done when `from` is gone and `to` is there, which is how a resumed run finds a finished move. */
function moveOnce(from: string, to: string): void {
  if (existsSync(from)) {
    renameSync(from, withParentDir(to));
    return;
  }
  if (existsSync(to)) return;
  throw new IssueError("validation", `cannot regroup the store into Efforts: ${from} is missing`);
}

function runStep(step: MigrationStep): void {
  switch (step.op) {
    case "write":
      replaceFileAtomically(withParentDir(storePath(step.path)), step.text);
      return;
    case "copy":
      cpSync(storePath(step.from), withParentDir(storePath(step.to)), { recursive: true });
      return;
    case "move":
      moveOnce(storePath(step.from), storePath(step.to));
      return;
    case "remove":
      rmSync(storePath(step.path), { recursive: true, force: true });
      return;
    case "meta":
      persistConversationMeta(step.meta);
      return;
    case "delegations":
      retargetDelegationIssueIds(step.conversationId, new Map(Object.entries(step.issueIds)));
      return;
    case "delegation-index":
      retargetDelegationIssues(new Map(Object.entries(step.issueIds)));
      return;
  }
}

/**
 * Regroup the store into Efforts once, at boot, after every other store
 * migration. Ideas, Outlines, Epics, project-level root Stories, and Reviews
 * become Efforts, work roots, and the items inside them; conversation anchors
 * and delegation records follow each id that changes. Returns the Efforts this
 * run wrote. Once the marker exists, nothing runs.
 */
export function migrateStoreToEfforts(): { efforts: string[] } {
  if (refusesStoreWrites()) return { efforts: [] };
  mkdirSync(issuesDir, { recursive: true });
  return withIssuesStoreLock(() => {
    ensureMigrations();
    if (existsSync(storePath(MIGRATION_FLAG))) return { efforts: [] };
    const plan = journaledPlan();
    for (const step of plan.steps) runStep(step);
    writeFileSync(storePath(MIGRATION_FLAG), "");
    rmSync(storePath(JOURNAL), { force: true });
    return { efforts: plan.efforts };
  });
}
