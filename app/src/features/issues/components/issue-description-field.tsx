import type { IssueDetail } from "@server/schemas";
import { useUpdateIssue } from "../api/mutations";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import { supportsAttachments } from "../lib/attachments";
import { Markdown } from "./markdown";
import { MarkdownEditorField } from "./markdown-editor-field";

export function IssueDescriptionField({
  issue,
  upload,
}: {
  issue: IssueDetail;
  upload?: UploadAttachmentMutation;
}) {
  const update = useUpdateIssue();
  const attach = supportsAttachments(issue.kind);
  return (
    <MarkdownEditorField
      title="Description"
      draftKey={issue.id}
      value={issue.description}
      version={issue.version}
      upload={upload}
      onSave={async (next) => {
        await update.mutateAsync({
          id: issue.id,
          patch: { description: next },
        });
      }}
      renderValue={(value) => (
        <Markdown issueId={attach ? issue.id : undefined} renderMermaid>{value}</Markdown>
      )}
      emptyText="Add a description."
    />
  );
}
