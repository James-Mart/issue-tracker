import type { DerivedState } from "../schemas.js";
import { refuseConflict } from "./errors.js";

export const OUTLINE_CHECK_OPEN = "outline-check-open";

/** Why coordination cannot start or resume on a work root, naming the Story whose outline check holds it. */
export type OutlineCheckRefusal = {
  reason: typeof OUTLINE_CHECK_OPEN;
  storyId: string;
  message: string;
};

/** Display-ready hold payload naming the Story whose open outline check holds coordination. */
export type OutlineCheckBlock = OutlineCheckRefusal & {
  storyTitle: string;
};

/**
 * True when work root `rootId` is held by an open outline check on one of its
 * Stories (derived `outlineCheckStoryId`).
 */
export function isHeldByOutlineCheck(
  rootId: string,
  derivedById: Readonly<Record<string, DerivedState>>,
): boolean {
  return derivedById[rootId].outlineCheckStoryId !== undefined;
}

/**
 * The refusal for starting or resuming coordination on work root `rootId`
 * while one of its Stories has an open outline check (derived
 * `outlineCheckStoryId`). Undefined when none does.
 */
export function outlineCheckRefusal(
  rootId: string,
  derivedById: Readonly<Record<string, DerivedState>>,
): OutlineCheckRefusal | undefined {
  const storyId = derivedById[rootId].outlineCheckStoryId;
  if (storyId === undefined) return undefined;
  return {
    reason: OUTLINE_CHECK_OPEN,
    storyId,
    message: `work root "${rootId}" is held by an open outline check on Story "${storyId}"`,
  };
}

/**
 * Refuse starting or resuming coordination on work root `rootId` while one of
 * its Stories has an open outline check: a `409` `conflict` with reason
 * `outline-check-open` and that Story's `storyId`.
 */
export function refuseWhileOutlineCheckOpen(
  rootId: string,
  derivedById: Readonly<Record<string, DerivedState>>,
): void {
  const refusal = outlineCheckRefusal(rootId, derivedById);
  if (refusal) refuseConflict(refusal.reason, refusal.message, { storyId: refusal.storyId });
}

/**
 * Resolve the display-ready outline-check hold for `rootId` when one of its
 * Stories has an open outline check, or `undefined` when coordination is free.
 */
export function outlineCheckBlockForRoot(
  rootId: string | undefined,
  derivedById: Readonly<Record<string, DerivedState>> | undefined,
  titleOf: (storyId: string) => string | undefined,
): OutlineCheckBlock | undefined {
  if (!rootId || !derivedById || !(rootId in derivedById)) return undefined;
  const refusal = outlineCheckRefusal(rootId, derivedById);
  if (!refusal) return undefined;
  // Fall back to the Story id if the blocking Story is absent from a filtered
  // client list; never hide an active hold.
  return {
    ...refusal,
    storyTitle: titleOf(refusal.storyId) ?? refusal.storyId,
  };
}
