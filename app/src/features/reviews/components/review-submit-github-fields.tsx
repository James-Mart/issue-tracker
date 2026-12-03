import type { GitHubReviewEvent } from "@server/schemas";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils/cn";

export type SubmitDestination = "agents" | "github";

/** Joined single-choice buttons. A disabled option stays visible. */
export function SegmentedChoice<T extends string>({
  label,
  options,
  value,
  onChange,
  testId,
}: {
  label: string;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
  testId: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      className="inline-flex w-fit rounded-md border border-border p-0.5"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={option.disabled}
            data-value={option.value}
            className={cn(
              "h-8 rounded px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 touch:h-11",
              selected
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

const EVENT_LABELS: Record<GitHubReviewEvent, string> = {
  COMMENT: "Comment",
  APPROVE: "Approve",
  REQUEST_CHANGES: "Request changes",
};

const EVENT_OPTIONS = (Object.keys(EVENT_LABELS) as GitHubReviewEvent[]).map((value) => ({
  value,
  label: EVENT_LABELS[value],
}));

/** GitHub needs a body to request changes, and a comment review needs a body or comments. */
export function githubSummaryRequired(event: GitHubReviewEvent, commentCount: number): boolean {
  if (event === "REQUEST_CHANGES") return true;
  return event === "COMMENT" && commentCount === 0;
}

/** Review type and summary for posting to the pull request. */
export function GitHubReviewFields({
  event,
  summary,
  commentCount,
  onEventChange,
  onSummaryChange,
}: {
  event: GitHubReviewEvent;
  summary: string;
  commentCount: number;
  onEventChange: (event: GitHubReviewEvent) => void;
  onSummaryChange: (summary: string) => void;
}) {
  const required = githubSummaryRequired(event, commentCount);
  return (
    <div className="flex flex-col gap-3">
      <SegmentedChoice
        label="Review type"
        options={EVENT_OPTIONS}
        value={event}
        onChange={onEventChange}
        testId="github-review-event"
      />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="github-review-summary">
          Summary{required ? "" : " (optional)"}
        </Label>
        <Textarea
          id="github-review-summary"
          data-testid="github-review-summary"
          value={summary}
          rows={3}
          onChange={(change) => onSummaryChange(change.target.value)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Posts publicly on the pull request as your GitHub account.
      </p>
    </div>
  );
}
