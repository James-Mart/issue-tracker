import { useEffect, useRef, type RefObject } from "react";

export type DetailPanel = "traces" | "timeline";

/**
 * One selection that opens a detail panel. Each selection is a new object, so
 * selecting the same row again reveals its panel again.
 */
export interface PanelRevealRequest {
  panel: DetailPanel;
}

/**
 * Brings `panel` into view for the selection that opened it: under the names
 * list on a phone, or below the fold of the detail column beside it, the
 * panel would open off screen. Returns the ref of the element to reveal. The
 * panel is revealed when the request arrives and again once `contentLoaded`,
 * when it has grown to its full height.
 */
export function useDetailPanelReveal(
  panel: DetailPanel,
  request: PanelRevealRequest | null,
  contentLoaded: boolean,
): RefObject<HTMLElement> {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (request?.panel !== panel) return;
    ref.current?.scrollIntoView({ block: "nearest" });
  }, [panel, request, contentLoaded]);
  return ref;
}
