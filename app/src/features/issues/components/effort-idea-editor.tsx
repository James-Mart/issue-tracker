import { useCallback } from "react";
import type { EffortDetail } from "@server/services/efforts";
import { useDeleteIdeaFile, useUpdateEffort } from "../api/mutations";
import { useIdeaFilesQuery } from "../api/queries";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import { ideaFileLinkHref, ideaFilesApiPath } from "../lib/attachments";
import { NamedFilesPanel } from "./attachments-panel";
import { Markdown } from "./markdown";
import { MarkdownEditorField } from "./markdown-editor-field";

/** The Effort's idea text and idea files, editable until outline version 1 exists. */
export function EffortIdeaEditor({
  effort,
  upload,
}: {
  effort: EffortDetail;
  upload: UploadAttachmentMutation;
}) {
  const update = useUpdateEffort();
  const files = useIdeaFilesQuery(effort.id, true);
  const remove = useDeleteIdeaFile(effort.id);
  const relativeHref = useCallback(
    (href: string) => ideaFileLinkHref(href, effort.id),
    [effort.id],
  );

  return (
    <>
      <MarkdownEditorField
        title="Idea"
        draftKey={effort.id}
        value={effort.ideaText}
        // idea.md has no record version; its text changes exactly when it is rewritten.
        version={effort.ideaText}
        upload={upload}
        onSave={async (next) => {
          await update.mutateAsync({ id: effort.id, patch: { ideaText: next } });
        }}
        renderValue={(value) => (
          <Markdown relativeHref={relativeHref} renderMermaid>{value}</Markdown>
        )}
        emptyText="Describe the idea. Planning grills it into the first outline."
      />
      <NamedFilesPanel
        title="Idea files"
        files={files}
        hrefFor={(item) => ideaFilesApiPath(effort.id, item.name)}
        upload={upload}
        remove={remove}
      />
    </>
  );
}
