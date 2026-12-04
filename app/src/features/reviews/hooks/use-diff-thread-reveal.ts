import { useEffect, type MutableRefObject } from "react";
import { useVirtualizer } from "@pierre/diffs/react";
import { threadNodeInPanel } from "@/features/issues/lib/issue-change-focus-thread";
import {
  diffScrollRoot,
  diffViewBelowHeader,
  paintedDiffLine,
  seekPaintedDiffLine,
  type DiffLineSeek,
} from "../lib/review-diff-line-scroll";
import type { DiffThreadReveal } from "./use-review-workbench-location";

/**
 * Scrolls a file section to a thread once per reveal request, then reports the
 * request done. Thread data refreshing does not re-run it: only a new request,
 * or the file expanding, does. Must render inside a `Virtualizer`.
 */
export function useDiffThreadReveal({
  sectionRef,
  reveal,
  line: lineAnchor,
  collapsed,
  onRevealed,
}: {
  sectionRef: MutableRefObject<HTMLElement | null>;
  reveal: DiffThreadReveal | undefined;
  /** The thread's diff line. Absent for file and Outdated threads, which scroll to their card. */
  line: { line: number; side: "old" | "new" } | undefined;
  collapsed: boolean;
  /** Must be stable; a new function restarts the reveal. */
  onRevealed: ((reveal: DiffThreadReveal) => void) | undefined;
}) {
  const virtualizer = useVirtualizer();
  if (virtualizer == null) {
    throw new Error("useDiffThreadReveal must render inside a Virtualizer");
  }
  const threadId = reveal?.threadId;
  const request = reveal?.request;
  const line = lineAnchor?.line;
  const side = lineAnchor?.side;
  useEffect(() => {
    if (threadId == null || request == null || collapsed) return;
    const panel = sectionRef.current;
    if (!panel) return;
    let cancelled = false;
    let frame = 0;
    let attempts = 0;
    const seek: DiffLineSeek = { spanKey: "", stuck: 0 };

    const landed = (node?: HTMLElement | null) => {
      node?.scrollIntoView({ block: "nearest", inline: "nearest" });
      onRevealed?.({ threadId, request });
    };

    // Code and other file cards above a thread card keep painting after it
    // first appears, pushing it down; follow it until it holds still, unless
    // the reader takes over scrolling.
    let userScrolled = false;
    const onUserScroll = () => {
      userScrolled = true;
    };
    const userInputs = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
    for (const type of userInputs) {
      window.addEventListener(type, onUserScroll, { passive: true, capture: true });
    }
    let lastTop: number | null = null;
    let stillFrames = 0;
    let settleFrames = 0;
    const settle = (node: HTMLElement) => {
      if (cancelled) return;
      settleFrames += 1;
      if (userScrolled || !node.isConnected) {
        onRevealed?.({ threadId, request });
        return;
      }
      const top = node.getBoundingClientRect().top;
      if (lastTop === null || Math.abs(top - lastTop) > 2) {
        node.scrollIntoView({ block: "nearest", inline: "nearest" });
        lastTop = node.getBoundingClientRect().top;
        stillFrames = 0;
      } else {
        stillFrames += 1;
      }
      if (stillFrames >= 15 || settleFrames >= 180) {
        onRevealed?.({ threadId, request });
        return;
      }
      frame = requestAnimationFrame(() => settle(node));
    };

    const step = () => {
      if (cancelled) return;
      attempts += 1;
      const node = threadNodeInPanel(panel, threadId);
      const host = panel.querySelector("diffs-container");
      const shadow = host instanceof HTMLElement ? host.shadowRoot : null;
      const row =
        line != null && side != null && shadow != null
          ? paintedDiffLine(shadow, side, line)
          : null;
      if (row != null) {
        const root = diffScrollRoot(virtualizer);
        const delta =
          row.getBoundingClientRect().top - diffViewBelowHeader(root, panel).start - 8;
        if (Math.abs(delta) > 2) {
          virtualizer.scrollTo({ top: virtualizer.getScrollTop() + delta });
        }
        landed();
        return;
      }

      if (line != null && side != null && shadow != null && attempts < 60) {
        seekPaintedDiffLine(virtualizer, panel, shadow, side, line, seek);
        frame = requestAnimationFrame(step);
        return;
      }

      if (node != null && node.getBoundingClientRect().height > 0) {
        settle(node);
        return;
      }
      if (attempts < 60 && (node == null || shadow != null)) {
        frame = requestAnimationFrame(step);
        return;
      }
      landed(node);
    };

    frame = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      for (const type of userInputs) {
        window.removeEventListener(type, onUserScroll, { capture: true });
      }
    };
  }, [collapsed, line, onRevealed, request, sectionRef, side, threadId, virtualizer]);
}
