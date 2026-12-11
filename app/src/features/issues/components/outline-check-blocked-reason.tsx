import { useId, type ReactNode } from "react";
import {
  OUTLINE_CHECK_OPEN,
  OUTLINE_CHECK_OPEN_PREFIX,
  outlineCheckBlockedText,
  type OutlineCheckBlock,
} from "../lib/outline-check-blocked";
import { IssueLink } from "./issue-link";
import { ActionWithDisabledReason } from "./quiet-row-action";

/** Shared disabled/a11y attributes for a coordination control held by an open outline check. */
export function useOutlineCheckGuard(
  block: OutlineCheckBlock | undefined,
  options: {
    pending?: boolean;
    disabled?: boolean;
    defaultTitle?: string;
    describeInline?: boolean;
  } = {},
) {
  const reasonId = useId();
  const {
    pending = false,
    disabled = false,
    defaultTitle,
    describeInline = true,
  } = options;
  return {
    reasonId,
    disabled: pending || disabled || Boolean(block),
    title: block ? outlineCheckBlockedText(block) : defaultTitle,
    ariaDescribedBy: block && describeInline ? reasonId : undefined,
    ariaBusy: (!block && pending) || undefined,
  };
}

/** Inline blocked reason linking the Story whose open outline check holds coordination. */
export function OutlineCheckBlockedReason({
  block,
}: {
  block: OutlineCheckBlock;
}) {
  return (
    <>
      {OUTLINE_CHECK_OPEN_PREFIX}
      <IssueLink
        id={block.storyId}
        className="font-medium text-primary underline-offset-4 hover:underline"
      >
        {block.storyTitle}
      </IssueLink>
      .
    </>
  );
}

/** Pairs a disabled coordination control with its linked `outline-check-open` reason. */
export function OutlineCheckGuardedAction({
  block,
  reasonId,
  reasonTestId,
  align = "center",
  children,
}: {
  block: OutlineCheckBlock | undefined;
  reasonId: string;
  reasonTestId: string;
  align?: "baseline" | "center";
  children: ReactNode;
}) {
  if (!block) return <>{children}</>;
  return (
    <ActionWithDisabledReason
      reason={<OutlineCheckBlockedReason block={block} />}
      reasonId={reasonId}
      reasonTestId={reasonTestId}
      reasonCode={OUTLINE_CHECK_OPEN}
      align={align}
      typography="prose"
    >
      {children}
    </ActionWithDisabledReason>
  );
}
