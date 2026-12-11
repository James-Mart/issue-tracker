import type { EffortDetail } from "@server/services/efforts";
import { useUpdateEffort } from "../api/mutations";
import { Markdown } from "./markdown";
import { MarkdownEditorField } from "./markdown-editor-field";

/** The human's freeform notes on an Effort, editable at every stage. */
export function EffortNotesEditor({ effort }: { effort: EffortDetail }) {
  const update = useUpdateEffort();
  return (
    <MarkdownEditorField
      title="Notes"
      draftKey={`${effort.id}:notes`}
      value={effort.notesText}
      // notes.md has no record version; its text changes exactly when it is rewritten.
      version={effort.notesText}
      voiceOwner="effort-notes"
      onSave={async (next) => {
        await update.mutateAsync({ id: effort.id, patch: { notesText: next } });
      }}
      renderValue={(value) => <Markdown renderMermaid>{value}</Markdown>}
      emptyText="Add notes about this Effort."
    />
  );
}
