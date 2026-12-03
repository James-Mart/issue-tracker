import { CircleSlash } from "lucide-react";
import type { IssueRecord } from "@server/schemas";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils/cn";
import { ModelBadge } from "./model-badge";
import { ReviewBadge } from "./review-badge";

export function IssueBadges({
  issue,
  compact = false,
  className,
}: {
  issue: IssueRecord;
  compact?: boolean;
  className?: string;
}) {
  const model = issue.kind === "task" ? issue.resolvedModel : undefined;
  const review =
    !compact && issue.kind === "story" ? issue.review : undefined;
  const noDiff =
    !compact && issue.kind === "task" ? issue.noDiff : undefined;

  if (!model && !review && !noDiff) return null;
  return (
    <span className={cn("flex items-center gap-1.5", className)}>
      {model ? <ModelBadge model={model} /> : null}
      {review ? <ReviewBadge status={review} /> : null}
      {noDiff ? (
        <Badge variant="secondary" className="gap-1" title="No source-controlled implementor changes">
          <CircleSlash className="h-3 w-3" />
          no diff
        </Badge>
      ) : null}
    </span>
  );
}
