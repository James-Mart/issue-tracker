import { GitBranch, Square, Volume2 } from "lucide-react";
import { CopyTextButton } from "@/features/issues/components/copy-text-button";
import { formatRelativeUpdatedAt } from "@/features/issues/lib/format-relative-updated-at";
import {
  isSpeechSupported,
  speakMarkdown,
  stopSpeaking,
  useSpeakingKey,
} from "../lib/speak-message";

const COPY_MARKDOWN_LABEL = "Copy Markdown";
const FORK_LABEL = "Fork conversation from here";
const READ_ALOUD_LABEL = "Read aloud";
const STOP_READING_LABEL = "Stop reading";
const META_ICON_BUTTON_CLASS =
  "inline-flex shrink-0 items-center justify-center text-muted-foreground hover:text-foreground touch:h-8 touch:w-8 [&_svg]:h-3 [&_svg]:w-3 touch:[&_svg]:h-4 touch:[&_svg]:w-4";

export function AssistantMetaRow({
  at,
  markdown,
  speechKey,
  onFork,
}: {
  at: string;
  markdown: string;
  /** Identifies this message to the shared read-aloud player. */
  speechKey: string;
  onFork: () => void;
}) {
  return (
    <div className="mt-1.5 flex items-center gap-2 px-1 font-mono text-[11px] text-muted-foreground">
      <time dateTime={at}>{formatRelativeUpdatedAt(at)}</time>
      <CopyTextButton
        text={markdown}
        label={COPY_MARKDOWN_LABEL}
        testId="assistant-meta-copy-markdown"
        className={`h-6 w-6 ${META_ICON_BUTTON_CLASS}`}
      />
      <button
        type="button"
        className={META_ICON_BUTTON_CLASS}
        aria-label={FORK_LABEL}
        title={FORK_LABEL}
        onClick={onFork}
      >
        <GitBranch aria-hidden />
      </button>
      {isSpeechSupported() ? (
        <ReadAloudButton markdown={markdown} speechKey={speechKey} />
      ) : null}
    </div>
  );
}

function ReadAloudButton({
  markdown,
  speechKey,
}: {
  markdown: string;
  speechKey: string;
}) {
  const speaking = useSpeakingKey() === speechKey;
  const label = speaking ? STOP_READING_LABEL : READ_ALOUD_LABEL;
  return (
    <button
      type="button"
      className={META_ICON_BUTTON_CLASS}
      aria-label={label}
      title={label}
      aria-pressed={speaking}
      data-testid="assistant-meta-read-aloud"
      onClick={() => (speaking ? stopSpeaking() : speakMarkdown(speechKey, markdown))}
    >
      {speaking ? (
        <Square aria-hidden />
      ) : (
        <Volume2 aria-hidden />
      )}
    </button>
  );
}
