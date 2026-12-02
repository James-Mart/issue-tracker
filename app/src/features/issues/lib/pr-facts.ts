import type { PrFacts, PrUnavailable } from "@server/services/delivery";

export function isPrUnavailable(
  value: PrFacts | PrUnavailable,
): value is PrUnavailable {
  return "reason" in value;
}

/** GitHub has not decided mergeability yet, so the cached facts are not final. */
export function isUnknownMergeable(
  value: PrFacts | PrUnavailable | undefined,
): boolean {
  return value !== undefined && !isPrUnavailable(value) && value.mergeable === "unknown";
}
