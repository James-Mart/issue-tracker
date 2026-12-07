import { Markdown } from "./markdown";

/** A derived work root or proposal's left-out statement, rendered in its author's words. */
export function LeftOutStatement({
  statement,
  testId,
}: {
  statement: string;
  testId: string;
}) {
  return (
    <div
      className="flex flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
      data-testid={testId}
    >
      <span className="font-mono text-[11px] text-muted-foreground">
        Left out of this shape
      </span>
      <Markdown>{statement}</Markdown>
    </div>
  );
}
