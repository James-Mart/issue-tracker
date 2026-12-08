import { existsSync, readdirSync, readFileSync } from "fs";
import { join, relative } from "path";
import { issuesDir } from "../config.js";
import { parseIssue, type Issue, type Problem } from "../schemas.js";
import {
  effortIds,
  effortItemsDir,
  effortRootsDir,
  isEffortDirectory,
  readEffort,
} from "./effort-store.js";
import { IssueError } from "./errors.js";
import { storeDirectoryNames } from "./store-directories.js";
import { ensurePullRequestMergePolicyRewritten } from "./merge-policy-pull-request.js";
import { parseWorkRootText } from "./work-root-record.js";

export interface ParsedIssue {
  issue?: Issue;
  problem?: Problem;
}

/**
 * Where one issue's record sits: a top-level store directory holding
 * `issue.json`, a directory inside an Effort — `items/<id>/issue.json` for a
 * Story or Task, `roots/<id>/root.json` for a work root — or
 * `items/<storyId>/review/review.json` (and the same `review/` directory
 * under a top-level Story). Ids are unique across the store, so a bare id
 * finds its record without naming the Effort.
 */
export type IssueLocation =
  | { dir: string; record: "issue.json"; effortId?: string }
  | { dir: string; record: "root.json"; effortId: string }
  | { dir: string; record: "review.json"; effortId?: string };

export interface LocatedRecord {
  id: string;
  location: IssueLocation;
}

function subdirectoryNames(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function readReviewRecord(
  filePath: string,
): { id: string } | { problem: string } | undefined {
  if (!existsSync(filePath)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { problem: `invalid review.json: ${detail}` };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { problem: "invalid review.json" };
  }
  const id = (raw as { id?: unknown }).id;
  if (typeof id !== "string" || id.length === 0) {
    return { problem: "review.json is missing id" };
  }
  return { id };
}

function addStoryReview(
  storyDir: string,
  effortId: string | undefined,
  records: LocatedRecord[],
  problems: Problem[],
  seen: Set<string>,
): void {
  const dir = join(storyDir, "review");
  const read = readReviewRecord(join(dir, "review.json"));
  if (!read) return;
  if ("problem" in read) {
    problems.push({ id: relative(issuesDir, join(dir, "review.json")), message: read.problem });
    return;
  }
  if (seen.has(read.id)) {
    problems.push({
      id: read.id,
      message: `duplicate issue id "${read.id}" at ${relative(issuesDir, dir)}`,
    });
    return;
  }
  seen.add(read.id);
  records.push({
    id: read.id,
    location: effortId
      ? { dir, record: "review.json", effortId }
      : { dir, record: "review.json" },
  });
}

// Last directory recorded for an id, by the whole-store scan or by search
// after a miss. Trusted only while that directory still exists.
const knownLocations = new Map<string, IssueLocation>();
let knownStoreDir = issuesDir;

function remember(id: string, location: IssueLocation): void {
  if (knownStoreDir !== issuesDir) {
    knownLocations.clear();
    knownStoreDir = issuesDir;
  }
  knownLocations.set(id, location);
}

function remembered(id: string): IssueLocation | undefined {
  if (knownStoreDir !== issuesDir) return undefined;
  const location = knownLocations.get(id);
  return location && existsSync(location.dir) ? location : undefined;
}

function effortRecords(effortId: string): LocatedRecord[] {
  const rootsDir = effortRootsDir(effortId);
  const itemsDir = effortItemsDir(effortId);
  return [
    ...subdirectoryNames(rootsDir).map((id): LocatedRecord => ({
      id,
      location: { dir: join(rootsDir, id), record: "root.json", effortId },
    })),
    ...subdirectoryNames(itemsDir).map((id): LocatedRecord => ({
      id,
      location: { dir: join(itemsDir, id), record: "issue.json", effortId },
    })),
  ];
}

function searchEfforts(id: string): IssueLocation | undefined {
  for (const effortId of effortIds()) {
    const root = join(effortRootsDir(effortId), id);
    if (existsSync(root)) return { dir: root, record: "root.json", effortId };
    const item = join(effortItemsDir(effortId), id);
    if (existsSync(item)) return { dir: item, record: "issue.json", effortId };
  }
  return undefined;
}

/** Every directory that may hold `review/review.json`. `false` stops the walk. */
function eachStoryDirectory(
  visit: (storyDir: string, effortId: string | undefined) => boolean | void,
): void {
  for (const name of storeDirectoryNames()) {
    if (isEffortDirectory(name)) {
      for (const storyId of subdirectoryNames(effortItemsDir(name))) {
        if (visit(join(effortItemsDir(name), storyId), name) === false) return;
      }
      continue;
    }
    if (visit(join(issuesDir, name), undefined) === false) return;
  }
}

function searchReviewRecords(id: string): IssueLocation | undefined {
  let found: IssueLocation | undefined;
  eachStoryDirectory((storyDir, effortId) => {
    const dir = join(storyDir, "review");
    const read = readReviewRecord(join(dir, "review.json"));
    if (!read || !("id" in read) || read.id !== id) return;
    found = effortId
      ? { dir, record: "review.json", effortId }
      : { dir, record: "review.json" };
    return false;
  });
  return found;
}

/**
 * Every issue record in the store. Top-level directories win over Effort
 * contents, and Efforts are taken in directory order — the precedence
 * `locateIssue` follows. A later directory claiming a taken id is reported
 * instead of listed. Each listed directory is recorded so a later
 * `locateIssue` of that id skips searching the store while the directory
 * exists.
 */
export function locateAllRecords(): { records: LocatedRecord[]; problems: Problem[] } {
  const records: LocatedRecord[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const efforts: string[] = [];
  for (const name of storeDirectoryNames()) {
    if (isEffortDirectory(name)) {
      efforts.push(name);
      continue;
    }
    seen.add(name);
    records.push({ id: name, location: { dir: join(issuesDir, name), record: "issue.json" } });
  }
  for (const record of efforts.flatMap(effortRecords)) {
    if (seen.has(record.id)) {
      problems.push({
        id: record.id,
        message: `duplicate issue id "${record.id}" at ${relative(issuesDir, record.location.dir)}`,
      });
      continue;
    }
    seen.add(record.id);
    records.push(record);
  }
  eachStoryDirectory((storyDir, effortId) => {
    addStoryReview(storyDir, effortId, records, problems, seen);
  });
  for (const record of records) remember(record.id, record.location);
  return { records, problems };
}

/** Where `id`'s record sits, or undefined when no store directory holds it. */
export function locateIssue(id: string): IssueLocation | undefined {
  if (isEffortDirectory(id)) return undefined;
  const top = join(issuesDir, id);
  if (existsSync(top)) return { dir: top, record: "issue.json" };
  const known = remembered(id);
  if (known) return known;
  const found = searchEfforts(id) ?? searchReviewRecords(id);
  if (found) remember(id, found);
  return found;
}

/**
 * Directory holding `id`'s record, description, comments, and attachments.
 * An id no directory holds yet resolves to a new top-level directory.
 */
export function issueDir(id: string): string {
  return locateIssue(id)?.dir ?? join(issuesDir, id);
}

export function recordPath(location: IssueLocation): string {
  return join(location.dir, location.record);
}

/**
 * Where `issue`'s record is written: where it already sits, else a new work
 * root under its Effort's `roots/`, else a Story review at
 * `<storyDir>/review/review.json`, else under its parent's Effort `items/`
 * when the parent is in an Effort, else top-level.
 */
export function recordPathForWrite(issue: Issue): string {
  const location = locateIssue(issue.id);
  if (location) return recordPath(location);
  if (issue.kind === "root") {
    return join(effortRootsDir(issue.effort), issue.id, "root.json");
  }
  if (issue.kind === "review" && issue.story) {
    const story = locateIssue(issue.story);
    if (!story) throw new IssueError("not_found", `unknown issue "${issue.story}"`);
    return join(story.dir, "review", "review.json");
  }
  const parent = "partOf" in issue ? locateIssue(issue.partOf) : undefined;
  const dir = parent?.effortId
    ? join(effortItemsDir(parent.effortId), issue.id)
    : join(issuesDir, issue.id);
  return join(dir, "issue.json");
}

export function issueJsonPath(id: string): string {
  const location = locateIssue(id);
  if (location) return recordPath(location);
  return join(issuesDir, id, "issue.json");
}

export function commentsJsonPath(id: string): string {
  return join(issueDir(id), "comments.jsonl");
}

export function missingRecord(id: string, location: IssueLocation): Problem {
  return { id, message: `missing ${location.record}` };
}

export function parseIssueText(id: string, text: string): ParsedIssue {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { problem: { id, message: `invalid issue.json: ${detail}` } };
  }
  const parsed = parseIssue(raw);
  if (!parsed.ok) {
    return { problem: { id, message: parsed.message } };
  }
  if (parsed.issue.id !== id) {
    return {
      issue: { ...parsed.issue, id },
      problem: {
        id,
        message: `issue.json id "${parsed.issue.id}" does not match directory name`,
      },
    };
  }
  return { issue: parsed.issue };
}

/** The graph record for one located record's text, or the problem that keeps it out. */
export function parseLocatedRecord({ id, location }: LocatedRecord, text: string): ParsedIssue {
  if (location.record === "issue.json" || location.record === "review.json") {
    return parseIssueText(id, text);
  }
  let projectId: string;
  try {
    projectId = readEffort(location.effortId).partOf;
  } catch (err) {
    if (!(err instanceof IssueError)) throw err;
    return { problem: { id, message: err.message } };
  }
  return parseWorkRootText(id, text, { effortId: location.effortId, projectId });
}

export function readIssueFile(id: string): ParsedIssue & { text?: string } {
  ensurePullRequestMergePolicyRewritten();
  const location = locateIssue(id) ?? { dir: join(issuesDir, id), record: "issue.json" };
  const path = recordPath(location);
  if (!existsSync(path)) {
    return { problem: missingRecord(id, location) };
  }
  const text = readFileSync(path, "utf8");
  return { ...parseLocatedRecord({ id, location }, text), text };
}
