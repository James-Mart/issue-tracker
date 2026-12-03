import type { Comment } from "@server/schemas";

type PostableComment = Pick<Comment, "body" | "source" | "anchor">;

function isUnposted(comment: PostableComment): boolean {
  return comment.source === undefined && comment.body.trim().length > 0;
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
