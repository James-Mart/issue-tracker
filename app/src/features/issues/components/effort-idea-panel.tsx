import { useCallback } from "react";
import type { Attachment } from "@server/services/attachments";
import type { EffortDetail } from "@server/services/efforts";
import { ShellInlineFault } from "@/app/shell-state";
import { useIdeaFilesQuery } from "../api/queries";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import { ideaFileLinkHref, ideaFilesApiPath, markdownMentionsFile } from "../lib/attachments";
import type { LifecycleStage } from "../lib/effort-lifecycle";
import { DetailEyebrow } from "./detail-section";
import { EffortIdeaEditor } from "./effort-idea-editor";
import { IdeaFileChipRow } from "./idea-file-chip-row";
import { Markdown } from "./markdown";

function EffortIdeaBody({
  effortId,
  text,
  files,
}: {
  effortId: string;
  text: string;
  files: Attachment[];
}) {
  const relativeHref = useCallback(
    (href: string) => ideaFileLinkHref(href, effortId),
    [effortId],
  );
  const extra = files.filter((file) => !markdownMentionsFile(text, file.name));
  if (!text.trim() && extra.length === 0) {
    return <p className="text-sm text-muted-foreground">No idea text.</p>;
  }
  return (
    <div className="flex flex-col gap-3" data-testid="effort-idea-body">
      <IdeaFileChipRow files={extra} hrefFor={(name) => ideaFilesApiPath(effortId, name)} />
      {text.trim() ? (
        <Markdown relativeHref={relativeHref} renderMermaid>
          {text}
        </Markdown>
      ) : null}
    </div>
  );
}

/** The idea as the outline started from it; read-only once an outline exists. */
function OriginalIdea({ effort }: { effort: EffortDetail }) {
  const files = useIdeaFilesQuery(effort.id, true);
  if (files.error) {
    return (
      <ShellInlineFault
        message={files.error.message}
        hint="Reload the page or try again in a moment."
      />
    );
  }
  if (files.isPending) {
    return (
      <p role="status" className="font-mono text-[11px] text-muted-foreground">
        Loading idea…
      </p>
    );
  }
  return <EffortIdeaBody effortId={effort.id} text={effort.ideaText} files={files.data} />;
}

export function EffortIdeaPanel({
  effort,
  stage,
  ideaUpload,
}: {
  effort: EffortDetail;
  stage: LifecycleStage;
  ideaUpload: UploadAttachmentMutation;
}) {
  return (
    <section className="flex flex-col gap-3" data-testid="effort-idea-panel">
      <DetailEyebrow>Idea</DetailEyebrow>
      {stage.state === "skipped" ? (
        <p className="text-sm text-muted-foreground">{stage.reason}</p>
      ) : effort.outline ? (
        <OriginalIdea effort={effort} />
      ) : (
        <EffortIdeaEditor effort={effort} upload={ideaUpload} />
      )}
    </section>
  );
}
