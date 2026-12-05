import type { DerivedState } from "../schemas.js";
import { refuseConflict } from "./errors.js";

/**
 * Why work root `rootId` cannot be worked while it is superseded, naming the
 * active work root of its chain. Undefined when it is not superseded.
 */
export function supersededRefusal(
  rootId: string,
  derivedById: Record<string, DerivedState>,
): { reason: "superseded"; message: string } | undefined {
  const state = derivedById[rootId];
  if (!state?.superseded) return undefined;
  return {
    reason: "superseded",
    message: `work root "${rootId}" is superseded; its active work root is "${state.activeWorkRoot}"`,
  };
}

/**
 * Refuse an operation that works work root `rootId` while it is superseded:
 * a `409` `conflict` with reason `superseded` naming its chain's active work
 * root.
 */
export function refuseSupersededWorkRoot(
  rootId: string,
  derivedById: Record<string, DerivedState>,
): void {
  const refusal = supersededRefusal(rootId, derivedById);
  if (refusal) refuseConflict(refusal.reason, refusal.message);
}
