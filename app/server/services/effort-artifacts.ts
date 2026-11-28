import { existsSync, readdirSync, readFileSync } from "fs";
import { join } from "path";
import { IssueError } from "./errors.js";
import { effortDir, ideaTextPath } from "./effort-store.js";

export type EffortArtifacts = {
  idea: boolean;
  outline: boolean;
  work: boolean;
  codeReview: boolean;
};

/** Saved outline bodies are `outline/<n>.md`, n a positive integer. */
const OUTLINE_VERSION_FILE = /^[1-9]\d*\.md$/;

function ideaPresent(id: string): boolean {
  const textPath = ideaTextPath(id);
  if (existsSync(textPath) && readFileSync(textPath, "utf8").trim().length > 0) {
    return true;
  }
  const ideaDir = join(effortDir(id), "idea");
  if (!existsSync(ideaDir)) return false;
  return readdirSync(ideaDir, { withFileTypes: true }).some((entry) => entry.isFile());
}

function outlineVersionExists(id: string): boolean {
  const outlineDir = join(effortDir(id), "outline");
  if (!existsSync(outlineDir)) return false;
  return readdirSync(outlineDir, { withFileTypes: true }).some(
    (entry) => entry.isFile() && OUTLINE_VERSION_FILE.test(entry.name),
  );
}

function workRootExists(id: string): boolean {
  const roots = join(effortDir(id), "roots");
  if (!existsSync(roots)) return false;
  return readdirSync(roots, { withFileTypes: true }).some(
    (entry) => entry.isDirectory() && existsSync(join(roots, entry.name, "root.json")),
  );
}

function unmergedStoryHasReview(id: string): boolean {
  const items = join(effortDir(id), "items");
  if (!existsSync(items)) return false;
  for (const entry of readdirSync(items, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const reviewPath = join(items, entry.name, "review", "review.json");
    if (!existsSync(reviewPath)) continue;
    const storyPath = join(items, entry.name, "issue.json");
    if (!existsSync(storyPath)) continue;
    if (storyIsUnmerged(entry.name, storyPath)) return true;
  }
  return false;
}

function storyIsUnmerged(storyId: string, path: string): boolean {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new IssueError("validation", `invalid story "${storyId}" issue.json: ${detail}`);
  }
  if (!raw || typeof raw !== "object") {
    throw new IssueError("validation", `invalid story "${storyId}" issue.json`);
  }
  const story = raw as { kind?: unknown; merged?: unknown };
  if (story.kind !== "story") return false;
  return story.merged !== true;
}

/** Derived `{ idea, outline, work, codeReview }` for one Effort. */
export function effortArtifacts(id: string): EffortArtifacts {
  return {
    idea: ideaPresent(id),
    outline: outlineVersionExists(id),
    work: workRootExists(id),
    codeReview: unmergedStoryHasReview(id),
  };
}
