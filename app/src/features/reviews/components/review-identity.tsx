export function ReviewIdentity({
  title,
  id,
  missing,
}: {
  title: string;
  /** Branch id, issue id, PR number, etc. Omit for title-only rows. */
  id?: string;
  missing?: boolean;
}) {
  const showSecondaryId = id !== undefined && id.length > 0;
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      <span
        className={
          missing
            ? "truncate font-medium text-[hsl(var(--blocked))]"
            : "truncate font-medium text-foreground"
        }
      >
        {title}
      </span>
      {showSecondaryId ? (
        <span className="font-mono text-xs tabular-nums text-muted-foreground">{id}</span>
      ) : null}
    </div>
  );
}
