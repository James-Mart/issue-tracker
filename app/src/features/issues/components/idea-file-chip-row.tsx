import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DownloadLink } from "./named-file-gallery";

/** Compact wrapping row of an idea's files. */
export function IdeaFileChipRow({
  files,
  hrefFor,
  onRemove,
  removingName,
  onAdd,
  addDisabled = false,
}: {
  files: readonly { name: string }[];
  hrefFor: (name: string) => string;
  onRemove?: (name: string) => void;
  /** Name of the file whose remove is in flight; that chip's control is disabled. */
  removingName?: string;
  onAdd?: () => void;
  /** Keeps the add control in the row while an upload is already in flight. */
  addDisabled?: boolean;
}) {
  if (files.length === 0 && !onAdd) return null;
  return (
    <ul
      className="flex list-none flex-wrap items-center gap-1.5 p-0"
      aria-label="Idea files"
      data-testid="idea-file-chip-row"
    >
      {files.map((file) => {
        const removeLabel = `Remove ${file.name}`;
        return (
          <li
            key={file.name}
            className="flex max-w-full min-w-0"
            data-idea-file={file.name}
          >
            <Badge
              variant="secondary"
              className="h-auto max-w-full min-w-0 gap-0.5 whitespace-normal px-1.5 py-0.5 font-normal"
            >
              <span className="min-w-0 font-mono text-xs [overflow-wrap:anywhere]">
                {file.name}
              </span>
              <DownloadLink
                href={hrefFor(file.name)}
                name={file.name}
                className="h-7 w-7"
              />
              {onRemove ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0"
                  title={removeLabel}
                  aria-label={removeLabel}
                  disabled={removingName === file.name}
                  onClick={() => onRemove(file.name)}
                >
                  <Trash2 className="text-destructive" />
                </Button>
              ) : null}
            </Badge>
          </li>
        );
      })}
      {onAdd ? (
        <li>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={addDisabled}
            data-testid="idea-file-add"
            onClick={onAdd}
          >
            <Plus />
            Add file
          </Button>
        </li>
      ) : null}
    </ul>
  );
}
