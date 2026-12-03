import { useCallback, useEffect, useMemo, useRef } from "react";
import type {
  DiffLineAnnotation,
  FileDiffMetadata,
  SelectedLineRange,
} from "@pierre/diffs/react";
import { toast } from "sonner";
import { useDiffComposer } from "../components/comments/diff-thread-composer";
import type { CommentThread } from "../lib/comment-threads";
import {
  composerOpensInFile,
  isLineComposer,
  lineComposerInPatchHunks,
  newComposerForRange,
} from "../lib/diff-thread-anchor";
import {
  keepAnnotationOrder,
  mergeComposerAnnotation,
  placeThreadsInFile,
} from "../lib/issue-change-inline-threads";

/** Fills the slot of a line that no longer has threads or a composer. */
const NO_THREADS: CommentThread[] = [];

/** `keepAnnotationOrder` against the annotations the last committed render showed. */
function useKeepAnnotationOrder(
  next: DiffLineAnnotation<CommentThread[]>[],
): DiffLineAnnotation<CommentThread[]>[] {
  const shownRef = useRef<DiffLineAnnotation<CommentThread[]>[]>([]);
  const ordered = useMemo(
    () => keepAnnotationOrder(shownRef.current, next, NO_THREADS),
    [next],
  );
  useEffect(() => {
    shownRef.current = ordered;
  }, [ordered]);
  return ordered;
}

/**
 * Thread and new-thread composer annotations for one file diff, with its
 * line-selection handlers. `hunksOnly` refuses a line thread outside one of
 * the patch's hunks, where a pull request review cannot place it.
 */
export function useFileThreadAnnotations(
  fileDiff: FileDiffMetadata,
  threads: CommentThread[],
  { hunksOnly = false }: { hunksOnly?: boolean } = {},
) {
  const { open, openNew } = useDiffComposer();
  const { located, unlocated } = useMemo(
    () => placeThreadsInFile(threads, fileDiff),
    [fileDiff, threads],
  );
  const lines = useMemo(() => {
    if (open?.kind !== "new" || !isLineComposer(open) || !composerOpensInFile(open, fileDiff)) {
      return located;
    }
    return mergeComposerAnnotation(located, open);
  }, [fileDiff, located, open]);
  const annotations = useKeepAnnotationOrder(lines);
  const openFromRange = useCallback(
    (range: SelectedLineRange) => {
      const composer = newComposerForRange(range, fileDiff);
      if (
        hunksOnly &&
        isLineComposer(composer) &&
        !lineComposerInPatchHunks(composer, fileDiff)
      ) {
        toast.error("Comment on lines inside one hunk of the diff", {
          description: "GitHub only takes comments on changed lines and the context shown around them.",
        });
        return;
      }
      openNew(composer);
    },
    [fileDiff, hunksOnly, openNew],
  );
  const onLineSelected = useCallback(
    (range: SelectedLineRange | null) => {
      if (range == null || range.start === range.end) return;
      openFromRange(range);
    },
    [openFromRange],
  );
  return { annotations, unlocated, openFromRange, onLineSelected };
}
