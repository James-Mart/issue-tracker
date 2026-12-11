import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Mic } from "lucide-react";
import { READING_MEASURE_CLASS } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { insertTextAtCaret } from "@/lib/insert-text-at-caret";
import { transcriptTextForCaret } from "@/lib/transcript-text-for-caret";
import { useTranscriptionCapabilityQuery } from "@/features/agents/api/queries";
import {
  VoiceErrorBar,
  VoiceRecordingBar,
  VoiceTranscribingField,
} from "@/features/agents/components/voice-chrome";
import { useVoiceRecording } from "@/features/agents/hooks/use-voice-recording";
import {
  release,
  tryAcquire,
  useVoiceSessionActiveOwner,
  type VoiceSessionOwner,
} from "@/features/agents/lib/voice-session-lock";
import { useDescriptionEditorUpload } from "../hooks/use-description-editor-upload";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import { DESCRIPTION_EDITOR_ATTR } from "../lib/attachment-files";
import {
  clearDescriptionDraft,
  readDescriptionDraft,
  writeDescriptionDraft,
} from "../lib/description-draft-storage";
import { InlineField } from "./inline-field";

const DRAFT_PERSIST_DEBOUNCE_MS = 300;

/**
 * Click-to-edit Markdown card with dictation, a local draft that survives
 * reloads, and paste/drop uploads through `upload` that insert a link.
 */
export function MarkdownEditorField({
  title,
  draftKey,
  value,
  version,
  upload,
  onSave,
  renderValue,
  emptyText,
  leading,
  voiceOwner = "description",
}: {
  title: string;
  /** Owner id for the unsaved draft in local storage. */
  draftKey: string;
  value: string;
  /** Changes when `value` is written outside this editor. */
  version: string;
  upload?: UploadAttachmentMutation;
  onSave: (next: string) => Promise<void>;
  /** Display for a non-blank `value`. */
  renderValue: (value: string) => ReactNode;
  emptyText: string;
  /** Sits in the card between the title and the editor body. */
  leading?: ReactNode;
  /** Dictation lock owner; distinct per editor that can share a page. */
  voiceOwner?: VoiceSessionOwner;
}) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const setDraftRef = useRef<((next: string) => void) | null>(null);
  const beginEditRef = useRef<(() => void) | null>(null);
  const skipDraftPersistRef = useRef(true);
  const caretPositionRef = useRef<number | null>(null);
  const pendingVoiceStartRef = useRef(false);
  const pendingSelectionRef = useRef<number | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const dictateLabel = `Dictate ${title.toLowerCase()}`;

  const {
    data: transcriptionCapability,
    isError: transcriptionCapabilityError,
  } = useTranscriptionCapabilityQuery();

  const applyDraft = useCallback((next: string) => {
    setDraft(next);
    setDraftRef.current?.(next);
  }, []);

  const { textareaRef, textareaProps, isUploading } =
    useDescriptionEditorUpload(upload, draft, applyDraft);

  const onTranscript = useCallback(
    (text: string) => {
      const caret = caretPositionRef.current ?? draftRef.current.length;
      const insert = transcriptTextForCaret(draftRef.current, caret, text);
      const inserted = insertTextAtCaret(
        draftRef.current,
        insert,
        caret,
        caret,
      );
      caretPositionRef.current = inserted.selectionStart;
      pendingSelectionRef.current = inserted.selectionStart;
      applyDraft(inserted.value);
    },
    [applyDraft],
  );

  const voice = useVoiceRecording({ onTranscript });

  const remoteVoiceOwner = useVoiceSessionActiveOwner();
  const peerHoldsVoiceSession =
    remoteVoiceOwner !== null && remoteVoiceOwner !== voiceOwner;

  const voiceState = voice.state;
  const showRecordingBar =
    voiceState === "recording" || voiceState === "review";
  const showVoiceError = voiceState === "error";
  const voiceSessionActive = voiceState !== "idle";

  const transcriptionUnavailable =
    transcriptionCapability?.available === false ||
    transcriptionCapabilityError;
  const micUnavailableReason = transcriptionCapabilityError
    ? "Speech model unavailable"
    : transcriptionCapability?.reason;
  const micDisabled =
    transcriptionUnavailable || voiceSessionActive || peerHoldsVoiceSession;

  const saveCaretAndStart = useCallback(() => {
    if (!tryAcquire(voiceOwner)) return;
    const el = textareaRef.current;
    caretPositionRef.current =
      el && typeof el.selectionStart === "number"
        ? el.selectionStart
        : draftRef.current.length;
    voice.start();
  }, [textareaRef, voice, voiceOwner]);

  const handleVoiceStart = useCallback(() => {
    if (micDisabled) return;
    if (!editing) {
      pendingVoiceStartRef.current = true;
      beginEditRef.current?.();
      return;
    }
    saveCaretAndStart();
  }, [editing, micDisabled, saveCaretAndStart]);

  useEffect(() => {
    if (!pendingVoiceStartRef.current || !editing) return;
    pendingVoiceStartRef.current = false;
    const end = draftRef.current.length;
    caretPositionRef.current = end;
    queueMicrotask(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(end, end);
      }
      if (!tryAcquire(voiceOwner)) return;
      voice.start();
    });
  }, [editing, textareaRef, voice, voiceOwner]);

  const prevVoiceStateRef = useRef(voiceState);
  useEffect(() => {
    const prev = prevVoiceStateRef.current;
    prevVoiceStateRef.current = voiceState;
    if (prev !== "idle" && voiceState === "idle") {
      release(voiceOwner);
    }
  }, [voiceState, voiceOwner]);

  useEffect(() => {
    return () => {
      release(voiceOwner);
    };
  }, [voiceOwner]);

  const resolveEditDraft = useCallback(
    (saved: string) => {
      skipDraftPersistRef.current = true;
      const stored = readDescriptionDraft(draftKey);
      if (stored === "") return saved;
      if (stored === saved) {
        clearDescriptionDraft(draftKey);
        return saved;
      }
      return stored;
    },
    [draftKey],
  );

  const onEditCancel = useCallback(() => {
    clearDescriptionDraft(draftKey);
  }, [draftKey]);

  const beforeKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.key !== "Escape" || voiceState === "idle") return false;
      e.preventDefault();
      voice.cancel();
      return true;
    },
    [voice, voiceState],
  );

  useEffect(() => {
    if (!editing || pendingSelectionRef.current === null) return;
    const selection = pendingSelectionRef.current;
    pendingSelectionRef.current = null;
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(selection, selection);
  }, [draft, editing, textareaRef]);

  useEffect(() => {
    if (!editing) return;
    if (skipDraftPersistRef.current) {
      skipDraftPersistRef.current = false;
      return;
    }
    const handle = window.setTimeout(() => {
      writeDescriptionDraft(draftKey, draft, value);
    }, DRAFT_PERSIST_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [draftKey, value, draft, editing]);

  return (
    <section className="rounded-lg border border-border bg-card p-5">
      <div className={cn("mb-3 min-w-0", READING_MEASURE_CLASS)}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-[hsl(var(--current))]">
            {title}
          </p>
          {showRecordingBar ? (
            <VoiceRecordingBar
              elapsedSeconds={voice.elapsedSeconds}
              live={voiceState === "recording"}
              onDiscard={voice.cancel}
              onConfirm={voice.confirm}
            />
          ) : showVoiceError ? (
            <VoiceErrorBar
              reason={voice.errorReason ?? "Something went wrong"}
              onRetry={voice.retry}
            />
          ) : voiceState === "transcribing" ? (
            <VoiceTranscribingField loadingModel={voice.warming} />
          ) : (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-9 w-9 shrink-0 bg-[hsl(var(--panel))] hover:border-[hsl(var(--rail-lit))]"
              title={
                transcriptionUnavailable && micUnavailableReason
                  ? micUnavailableReason
                  : dictateLabel
              }
              aria-label={dictateLabel}
              disabled={micDisabled}
              data-testid="voice-mic-button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleVoiceStart}
            >
              <Mic className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
      {leading ? (
        <div className={cn("mb-3 min-w-0", READING_MEASURE_CLASS)}>{leading}</div>
      ) : null}
      <div className={cn("min-w-0", READING_MEASURE_CLASS)}>
        <InlineField
          value={value}
          issue={{ version }}
          multiline
          richDisplay
          inputClassName="min-h-[280px] text-[13px] leading-relaxed"
          textareaRef={textareaRef}
          textareaProps={textareaProps}
          textareaAttrs={{ [DESCRIPTION_EDITOR_ATTR]: "" }}
          shouldDeferBlurCommit={() => isUploading || voiceSessionActive}
          beforeKeyDown={beforeKeyDown}
          beginEditRef={beginEditRef}
          onDraftChange={setDraft}
          setDraftRef={setDraftRef}
          resolveEditDraft={resolveEditDraft}
          onEditCancel={onEditCancel}
          onEditingChange={setEditing}
          onSave={async (next) => {
            if (next === value) return;
            await onSave(next);
            clearDescriptionDraft(draftKey);
          }}
          renderDisplayContent={(shown) =>
            shown.trim() ? (
              renderValue(shown)
            ) : (
              <p className="text-[15px] leading-[1.55] text-muted-foreground">
                {emptyText}
              </p>
            )
          }
        />
      </div>
    </section>
  );
}
