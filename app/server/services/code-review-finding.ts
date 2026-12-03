import type { SDKCustomTool, SDKJsonValue } from "@cursor/sdk";
import { z } from "zod";
import type { CommentAnchor } from "../../src/features/issues/lib/comment-anchor.js";
import { CODE_REVIEWER_ROLE } from "./code-review-runs.js";
import { appendComment } from "./comment-append.js";
import { readConversationMeta } from "./conversations.js";
import { readAll, readReviewOrThrow } from "./issues.js";
import { reviewedTipSha } from "./review-worktree.js";

export const CODE_REVIEWER_NAME = "Code reviewer";

const reviewFindingSchema = z.strictObject({
  path: z.string().min(1).describe("Repo-relative path of a file in the reviewed diff."),
  line: z.number().int().positive().optional().describe(
    "Line the finding anchors to, or the last line of a range. Omit to anchor to the whole file.",
  ),
  startLine: z.number().int().positive().optional().describe(
    "First line of a range that ends at `line`. At most `line`.",
  ),
  side: z.enum(["old", "new"]).optional().describe(
    "Diff side `line` counts on. Required with `line`.",
  ),
  kind: z.enum(["Correctness", "Security"]),
  severity: z.enum(["Blocking", "Should fix", "Consider"]),
  body: z.string().min(1).describe(
    "The explanation in Markdown. The tool adds the kind and severity label above it.",
  ),
});

type ReviewFinding = z.infer<typeof reviewFindingSchema>;

function findingAnchor(finding: ReviewFinding, commitSha: string): CommentAnchor {
  const { path, line, startLine, side } = finding;
  if (line === undefined) {
    if (side !== undefined || startLine !== undefined) {
      throw new Error("side and startLine need line; omit all three to anchor to the file");
    }
    return { path, commitSha };
  }
  if (side === undefined) throw new Error("line needs side: old or new");
  return {
    path,
    side,
    line,
    ...(startLine === undefined ? {} : { startLine }),
    commitSha,
  };
}

/** The code reviewer run this conversation is, and the review it is scoped to. */
function codeReviewRun(
  conversationId: string | undefined,
): { runId: string; reviewId: string } {
  const meta = conversationId ? readConversationMeta(conversationId) : undefined;
  if (
    meta?.role !== CODE_REVIEWER_ROLE ||
    meta.channel !== "review" ||
    meta.issueId === undefined
  ) {
    throw new Error("review_finding runs only in a code reviewer run on a review");
  }
  return { runId: meta.id, reviewId: meta.issueId };
}

async function postFinding(
  conversationId: string | undefined,
  finding: ReviewFinding,
): Promise<string> {
  const { runId, reviewId } = codeReviewRun(conversationId);
  const tip = reviewedTipSha(readReviewOrThrow(reviewId), readAll().issues);
  const comment = await appendComment(reviewId, {
    role: "agent",
    name: CODE_REVIEWER_NAME,
    body: `**${finding.kind} · ${finding.severity}**\n\n${finding.body}`,
    anchor: findingAnchor(finding, tip),
    source: { kind: "code-reviewer", runId },
  });
  return JSON.stringify({ id: comment.id });
}

/** `review_finding`, scoped to the review of the conversation the tools are built for. */
export function createReviewFindingTools(
  conversationId: string | undefined,
): Record<string, SDKCustomTool> {
  return {
    review_finding: {
      description:
        "Post one finding as a new thread on the review under code review, anchored to a line, a line range, or a file of its diff.",
      inputSchema: z.toJSONSchema(reviewFindingSchema) as Record<string, SDKJsonValue>,
      execute: async (args) =>
        postFinding(conversationId, reviewFindingSchema.parse(args)),
    },
  };
}
