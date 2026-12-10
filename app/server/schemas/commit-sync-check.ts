import { z } from "zod";

const nonEmpty = z.string().min(1);

export const COMMIT_SYNC_CHECK_STATUSES = [
  "queued",
  "checking",
  "waiting",
  "reconciling",
  "failed",
  "settled",
] as const;

export const COMMIT_SYNC_CHECK_VERDICTS = [
  "unchanged",
  "yes",
  "not-now",
  "dismissed",
] as const;

export const COMMIT_SYNC_CHECK_FAILURE_PHASES = ["check", "reconcile"] as const;

export const commitSyncCheckFailureSchema = z
  .object({
    phase: z.enum(COMMIT_SYNC_CHECK_FAILURE_PHASES),
    reason: nonEmpty,
  })
  .strict();

const commitSyncCheckFields = z
  .object({
    outline: nonEmpty,
    status: z.enum(COMMIT_SYNC_CHECK_STATUSES),
    // When the check queued behind its Effort's active check or draft.
    queuedAt: nonEmpty.optional(),
    commits: z.array(nonEmpty).min(1),
    taskIds: z.array(nonEmpty).min(1),
    conversationId: nonEmpty.optional(),
    reconcilerConversationId: nonEmpty.optional(),
    version: z.number().int().positive().optional(),
    verdict: z.enum(COMMIT_SYNC_CHECK_VERDICTS).optional(),
    descriptionUpdated: z.literal(true).optional(),
    failure: commitSyncCheckFailureSchema.optional(),
  })
  .strict();

export const commitSyncCheckSchema = commitSyncCheckFields.superRefine((value, ctx) => {
  if ((value.status === "queued") !== (value.queuedAt !== undefined)) {
    ctx.addIssue({
      code: "custom",
      message: "queuedAt is required on, and only valid on, a queued check",
      path: ["queuedAt"],
    });
  }
});

/** Body for `POST .../outline-check/unchanged`. The field matches the stored check. */
export const unchangedOutlineCheckBodySchema = commitSyncCheckFields
  .pick({ descriptionUpdated: true })
  .strict();

export type UnchangedOutlineCheckBody = z.infer<typeof unchangedOutlineCheckBodySchema>;

/** The stored field when the Story description was rewritten; otherwise no field. */
export function descriptionUpdatedField(
  updated: boolean | undefined,
): { descriptionUpdated: true } | Record<string, never> {
  return updated ? { descriptionUpdated: true } : {};
}

export type CommitSyncCheckStatus = (typeof COMMIT_SYNC_CHECK_STATUSES)[number];
export type CommitSyncCheckVerdict = (typeof COMMIT_SYNC_CHECK_VERDICTS)[number];
export type CommitSyncCheckFailure = z.infer<typeof commitSyncCheckFailureSchema>;
export type CommitSyncCheck = z.infer<typeof commitSyncCheckSchema>;

/** Open means any status other than `settled`. */
export function isCommitSyncCheckOpen(
  check: CommitSyncCheck | undefined,
): check is CommitSyncCheck {
  return check !== undefined && check.status !== "settled";
}
