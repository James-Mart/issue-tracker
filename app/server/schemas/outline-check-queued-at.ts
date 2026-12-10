import type { z } from "zod";

/** Enforce that `queuedAt` is set on, and only on, a `queued` outline check. */
export function refineQueuedAtWhenQueued(
  value: { status: string; queuedAt?: string },
  ctx: z.RefinementCtx,
): void {
  if ((value.status === "queued") !== (value.queuedAt !== undefined)) {
    ctx.addIssue({
      code: "custom",
      message: "queuedAt is required on, and only valid on, a queued check",
      path: ["queuedAt"],
    });
  }
}
