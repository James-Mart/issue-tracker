import { cn } from "@/lib/utils/cn";
import { IssueLink } from "./issue-link";

/** Link from a copied Story on the work-root rail or shape gate to its source Story. */
export function CopiedFromStoryLink({
  sourceId,
  dimmed,
  testId,
}: {
  sourceId: string;
  dimmed?: boolean;
  testId?: string;
}) {
  return (
    <span data-testid={testId}>
      <IssueLink
        id={sourceId}
        className={cn(
          "w-fit text-xs hover:underline",
          dimmed ? "text-muted-foreground hover:text-foreground" : "text-primary",
        )}
      >
        Copied from <span className="font-mono tabular-nums">{sourceId}</span>
      </IssueLink>
    </span>
  );
}
