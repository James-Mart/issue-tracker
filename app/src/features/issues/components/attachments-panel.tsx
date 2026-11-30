import { useRef } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Paperclip, Trash2, Upload } from "lucide-react";
import type { IssueDetail } from "@server/schemas";
import type { Attachment } from "@server/services/attachments";
import { ShellInlineFault } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAttachmentsQuery } from "../api/queries";
import { useDeleteAttachment } from "../api/mutations";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import { attachmentsApiPath, supportsAttachments } from "../lib/attachments";
import { SettingsCard } from "./detail-section";
import { NamedFileGroups } from "./named-file-gallery";

export function IssueAttachmentsSection({
  issue,
  upload,
}: {
  issue: IssueDetail;
  upload?: UploadAttachmentMutation;
}) {
  if (!supportsAttachments(issue.kind) || !upload) return null;
  return <AttachmentsPanel issue={issue} upload={upload} />;
}

type DeleteFileMutation = ReturnType<typeof useDeleteAttachment>;

function DeleteButton({
  item,
  remove,
  className,
  label,
}: {
  item: Attachment;
  remove: DeleteFileMutation;
  className?: string;
  label?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size={label ? "sm" : "icon-sm"}
      className={className}
      title={`Delete ${item.name}`}
      disabled={remove.isPending && remove.variables === item.name}
      onClick={() => remove.mutate(item.name)}
    >
      <Trash2 className="h-3.5 w-3.5 text-destructive" />
      {label ? "Delete" : null}
    </Button>
  );
}

export function AttachmentsPanel({
  issue,
  upload,
}: {
  issue: IssueDetail;
  upload: UploadAttachmentMutation;
}) {
  const files = useAttachmentsQuery(issue.id);
  const remove = useDeleteAttachment(issue.id);
  return (
    <NamedFilesPanel
      title="Attachments"
      files={files}
      hrefFor={(item) => attachmentsApiPath(issue.id, item.name)}
      upload={upload}
      remove={remove}
    />
  );
}

/** Upload, list, preview, and delete one folder of named files. */
export function NamedFilesPanel({
  title,
  files,
  hrefFor,
  upload,
  remove,
}: {
  title: string;
  files: Pick<UseQueryResult<Attachment[], Error>, "data" | "isLoading" | "error">;
  hrefFor: (item: Attachment) => string;
  upload: UploadAttachmentMutation;
  remove: DeleteFileMutation;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { data, isLoading, error } = files;
  const items = data ?? [];
  const noun = title.toLowerCase();

  const onPick = () => inputRef.current?.click();

  const onFileChange = (files: FileList | null) => {
    const file = files?.[0];
    if (!file || upload.isPending) return;
    upload.mutate(file, {
      onSettled: () => {
        if (inputRef.current) inputRef.current.value = "";
      },
    });
  };

  return (
    <SettingsCard
      title={title}
      action={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onPick}
            disabled={upload.isPending}
          >
            <Upload className="h-3.5 w-3.5" />
            Upload
          </Button>
          <input
            ref={inputRef}
            type="file"
            className="hidden"
            onChange={(e) => onFileChange(e.target.files)}
          />
        </>
      }
    >
      {error ? (
        <ShellInlineFault
          message={error.message}
          hint="Check the server, then retry the list."
        />
      ) : null}

      {isLoading ? (
        <div className="space-y-2" role="status" aria-live="polite">
          <p className="font-mono text-[11px] text-muted-foreground">
            Loading {noun}…
          </p>
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-2/3" />
        </div>
      ) : items.length === 0 && !error ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Paperclip className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>No {noun} yet. Use Upload to add a file.</span>
        </p>
      ) : items.length > 0 ? (
        <NamedFileGroups
          items={items}
          hrefFor={hrefFor}
          thumbExtra={(item) => (
            <DeleteButton
              item={item}
              remove={remove}
              className="h-6 w-6 sm:h-7 sm:w-7"
            />
          )}
          rowExtra={(item) => <DeleteButton item={item} remove={remove} />}
          lightboxExtra={(item) => (
            <DeleteButton
              item={item}
              remove={remove}
              label
              className="text-destructive"
            />
          )}
        />
      ) : null}

      {upload.isPending ? (
        <p className="mt-2 font-mono text-[11px] text-muted-foreground">
          Uploading…
        </p>
      ) : null}

      {upload.isError ? (
        <ShellInlineFault
          className="mt-2"
          message={
            upload.error instanceof Error
              ? upload.error.message
              : "Upload failed."
          }
          hint="Pick the file again, or check the server."
        />
      ) : null}
    </SettingsCard>
  );
}
