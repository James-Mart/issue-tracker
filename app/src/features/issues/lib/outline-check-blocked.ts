import {
  OUTLINE_CHECK_OPEN,
  outlineCheckBlockForRoot,
  type OutlineCheckBlock,
} from "@server/services/outline-check-hold";

export { OUTLINE_CHECK_OPEN, outlineCheckBlockForRoot, type OutlineCheckBlock };

/** Shared sentence prefix for plain-text tooltips and linked JSX blocked reasons. */
export const OUTLINE_CHECK_OPEN_PREFIX = "An outline check is open on ";

/** Plain-text disabled reason for native tooltips (`title`). */
export function outlineCheckBlockedText(block: OutlineCheckBlock): string {
  return `${OUTLINE_CHECK_OPEN_PREFIX}${block.storyTitle}.`;
}
