import type { Comment } from "@server/schemas";

type PostableComment = Pick<Comment, "body" | "source" | "anchor">;

function isUnposted(comment: PostableComment): boolean {
  return comment.source?.kind !== "github" && comment.body.trim().length > 0;
}

/**
 * Comments of one included thread that posting to GitHub sends, root first.
 * Empty when the thread has nothing to send or GitHub has no place for it: an
 * unposted root needs an anchor to become an inline comment, and GitHub
 * threads replies only under an inline comment.
 */
export function commentsToPostToGitHub<T extends PostableComment>(
  root: T,
  replies: readonly T[],
): T[] {
  if (!root.anchor) return [];
  return [root, ...replies].filter(isUnposted);
}

/** Inclusive line numbers one diff hunk covers on one side. */
export type DiffLineRange = { start: number; end: number };

/** GitHub takes a line comment only when its first and last lines sit in one hunk. */
export function linesInOneHunk(
  hunks: readonly DiffLineRange[],
  startLine: number,
  line: number,
): boolean {
  return hunks.some((hunk) => hunk.start <= startLine && line <= hunk.end);
}

export function anchorLinesLabel(anchor: { line: number; startLine?: number }): string {
  return anchor.startLine !== undefined && anchor.startLine < anchor.line
    ? `lines ${anchor.startLine}–${anchor.line}`
    : `line ${anchor.line}`;
}

/** Why GitHub would refuse an anchor at `path`, or undefined when it takes it. */
export function anchorOutsideDiffReason(
  path: string,
  anchor: { line: number; startLine?: number } | undefined,
  hunks: readonly DiffLineRange[] | null,
): string | undefined {
  if (hunks === null) return `${path} is not changed in this review`;
  if (!anchor) return undefined;
  if (linesInOneHunk(hunks, anchor.startLine ?? anchor.line, anchor.line)) return undefined;
  return `${path} ${anchorLinesLabel(anchor)} ${
    anchor.startLine !== undefined && anchor.startLine < anchor.line ? "are" : "is"
  } outside one hunk of the diff; GitHub only takes comments on changed lines and the context shown around them`;
}
