import { existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { dirname, join } from "path";
import {
  outlinePendingDraftSchema,
  type OutlinePendingDraft,
} from "../schemas.js";
import { IssueError } from "./errors.js";
import { replaceFileAtomically } from "./issues-store-lock.js";
import { outlineDraftFilesDir } from "./outline-artifact-paths.js";
import { removeDraftPredatedDirectionIds } from "./outline-draft-predated.js";

/** The outline's pending draft. Absent when the outline has none. */
export function outlineDraftPath(id: string): string {
  return join(outlineDraftFilesDir(id), "draft.json");
}

/**
 * Pending draft at `path`, or `undefined` when that file is absent.
 * A present file that is not `{ body, review, submission }` or
 * `{ body, story }` is an error.
 */
export function readPendingOutlineDraft(path: string): OutlinePendingDraft | undefined {
  if (!existsSync(path)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new IssueError("validation", `invalid outline draft at ${path}: ${detail}`);
  }
  const parsed = outlinePendingDraftSchema.safeParse(raw);
  if (!parsed.success) {
    throw new IssueError(
      "validation",
      `invalid outline draft at ${path}: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

/** Pending draft for an outline, or `undefined` when it has none. */
export function readOutlineDraft(id: string): OutlinePendingDraft | undefined {
  return readPendingOutlineDraft(outlineDraftPath(id));
}

/** The draft's owner as prose: `review "<id>"` or `story "<id>"`. */
export function describeOutlineDraftOwner(draft: OutlinePendingDraft): string {
  return "story" in draft ? `story "${draft.story}"` : `review "${draft.review}"`;
}

/** True when `draft` exists and belongs to Story `storyId`. */
export function isOutlineDraftOwnedByStory(
  draft: OutlinePendingDraft | undefined,
  storyId: string,
): boolean {
  return draft !== undefined && "story" in draft && draft.story === storyId;
}

/** True when `draft` exists and belongs to `reviewId`'s `submissionId`. */
export function isOutlineDraftOwnedByReviewSubmission(
  draft: OutlinePendingDraft | undefined,
  reviewId: string,
  submissionId: string,
): boolean {
  return (
    draft !== undefined &&
    !("story" in draft) &&
    draft.review === reviewId &&
    draft.submission === submissionId
  );
}

/**
 * Refuse a body save while a draft is pending at `path`. The error carries
 * the owner's id as `review` or `story`.
 */
export function assertNoPendingOutlineDraft(
  path: string,
  message: (draft: OutlinePendingDraft) => string,
): void {
  const draft = readPendingOutlineDraft(path);
  if (draft === undefined) return;
  const owner = "story" in draft ? { story: draft.story } : { review: draft.review };
  throw new IssueError("conflict", message(draft), owner);
}

/** Refusal for publishing a draft whose body is already the latest saved one. */
export function draftMatchesSavedBody(id: string): IssueError {
  return new IssueError("validation", `outline "${id}" draft matches the saved body`);
}

export function writeOutlineDraft(id: string, draft: OutlinePendingDraft): void {
  const path = outlineDraftPath(id);
  mkdirSync(dirname(path), { recursive: true });
  replaceFileAtomically(path, `${JSON.stringify(draft, null, 2)}\n`);
}

export function removeOutlineDraft(id: string): void {
  const path = outlineDraftPath(id);
  if (!existsSync(path)) {
    throw new IssueError("validation", `outline "${id}" has no pending draft`);
  }
  rmSync(path);
  removeDraftPredatedDirectionIds(id);
}

/** Drop the draft after publish when it is still the body that was saved. */
export function removeOutlineDraftIfUnchanged(id: string, body: string): void {
  if (readOutlineDraft(id)?.body === body) removeOutlineDraft(id);
}

/** Drop the pending draft when one exists. Absent is a no-op. */
export function discardOutlineDraftIfPresent(id: string): void {
  const path = outlineDraftPath(id);
  if (!existsSync(path)) return;
  rmSync(path);
  removeDraftPredatedDirectionIds(id);
}
