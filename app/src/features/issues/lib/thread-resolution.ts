import type { CommentAnchor, CommentSource, GitHubCommentSource } from "@server/schemas";

/**
 * An anchored root on GitHub — mirrored from a review thread or published
 * there — is a GitHub review thread, so GitHub alone resolves and unresolves
 * it. Unanchored GitHub roots (conversation comments, review summaries) have
 * no GitHub resolution and stay resolvable in the tracker.
 */
export function githubOwnsResolution<
  T extends { source?: CommentSource; anchor?: CommentAnchor },
>(root: T): root is T & { source: GitHubCommentSource; anchor: CommentAnchor } {
  return root.source?.kind === "github" && root.anchor !== undefined;
}
