import { ShellInlineFault } from "@/app/shell-state";
import { useDeleteIdeaFile } from "../api/mutations";
import { useIdeaFilesQuery } from "../api/queries";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import { useSingleFilePick } from "../hooks/use-single-file-pick";
import { ideaFilesApiPath } from "../lib/attachments";
import { IdeaFileChipRow } from "./idea-file-chip-row";

/** Idea-file chips, add control, and upload status for the Idea card. */
export function IdeaFilesLeading({
  effortId,
  upload,
}: {
  effortId: string;
  upload: UploadAttachmentMutation;
}) {
  const files = useIdeaFilesQuery(effortId, true);
  const remove = useDeleteIdeaFile(effortId);
  const { inputRef, onPick, onFileChange } = useSingleFilePick(upload);

  return (
    <div className="flex flex-col gap-2">
      {files.error ? (
        <ShellInlineFault
          message={files.error.message}
          hint="Check the server, then retry the list."
        />
      ) : null}
      {files.isPending ? (
        <p role="status" className="font-mono text-[11px] text-muted-foreground">
          Loading idea files…
        </p>
      ) : null}
      <IdeaFileChipRow
        files={files.data ?? []}
        hrefFor={(name) => ideaFilesApiPath(effortId, name)}
        onRemove={(name) => remove.mutate(name)}
        removingName={remove.isPending ? remove.variables : undefined}
        onAdd={onPick}
        addDisabled={upload.isPending}
      />
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        onChange={(event) => onFileChange(event.target.files)}
      />
      {upload.isPending ? (
        <p className="font-mono text-[11px] text-muted-foreground">
          Uploading…
        </p>
      ) : null}
      {upload.isError ? (
        <ShellInlineFault
          message={
            upload.error instanceof Error
              ? upload.error.message
              : "Upload failed."
          }
          hint="Pick the file again, or check the server."
        />
      ) : null}
    </div>
  );
}
