import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Mic, Paperclip, Pause, Play, Send, Square, Upload, X } from "lucide-react";
import { READING_MEASURE_CLASS } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { currentGlow } from "@/components/ui/overlay-surfaces";
import {
  VoiceErrorBar,
  VoiceRecordingBar,
  VoiceTranscribingField,
} from "./voice-chrome";
import { AttachmentImagePreview } from "./attachment-image-preview";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useIsCoarsePointer } from "@/hooks/use-coarse-pointer";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils/cn";
import { insertTextAtCaret } from "@/lib/insert-text-at-caret";
import { transcribeAudio } from "../api/client";
import { useAgentModelsQuery, useTranscriptionCapabilityQuery } from "../api/queries";
import { useVoiceRecording } from "../hooks/use-voice-recording";
import {
  release,
  tryAcquire,
  useVoiceSessionActiveOwner,
} from "../lib/voice-session-lock";
import {
  dataTransferHasFiles,
  ensureAttachmentFileName,
  filesFromDataTransfer,
} from "@/features/issues/lib/attachment-files";
import {
  formatAttachmentSize,
  isImageMime,
} from "@/features/issues/lib/attachments";
import type { ParkedRootResume } from "@/features/issues/hooks/use-parked-root-resume";
import {
  useCancelConversationRun,
  useDeleteConversationAttachment,
  useSendConversationMessage,
  useUpdateConversation,
  useUploadConversationAttachment,
} from "../api/mutations";
import {
  conversationAttachmentApiPath,
  type ConversationAttachment,
} from "../api/client";
import {
  clearComposerDraft,
  readComposerDraft,
  writeComposerDraft,
} from "../lib/composer-draft-storage";
import {
  clearComposerHeight,
  readComposerHeight,
  writeComposerHeight,
} from "../lib/composer-height-storage";
import {
  applyComposerAutoGrow,
  applyComposerExplicitHeight,
  clampDragHeight,
  COMPOSER_HEIGHT_ARROW_STEP_PX,
  COMPOSER_MIN_HEIGHT_PX,
  useThreadPaneHeight,
} from "../lib/composer-height";

function appliedFieldHeight(el: HTMLTextAreaElement): number {
  const fromStyle = Number.parseFloat(el.style.height);
  if (Number.isFinite(fromStyle) && fromStyle > 0) return fromStyle;
  return COMPOSER_MIN_HEIGHT_PX;
}

const DRAFT_PERSIST_DEBOUNCE_MS = 300;
const MAX_ATTACHMENT_MB = 25;

type UploadError = {
  name: string;
  size: number;
};

function ImageStagedChip({
  item,
  conversationId,
  onRemove,
}: {
  item: ConversationAttachment;
  conversationId: string;
  onRemove: () => void;
}) {
  return (
    <div
      className="flex shrink-0 rounded-md border border-border bg-[hsl(var(--panel-2))] py-1.5 pl-1.5 pr-1.5"
      data-staged-kind="image"
      data-testid={`staged-attachment-${item.name}`}
    >
      <div className="relative h-11 w-11 shrink-0 shell:h-9 shell:w-9">
        <AttachmentImagePreview
          src={conversationAttachmentApiPath(conversationId, item.name)}
          name={item.name}
          className="h-full w-full"
        />
        <button
          type="button"
          className="absolute right-0 top-0 inline-flex h-4 w-4 items-center justify-center rounded-sm border border-border bg-[hsl(var(--panel))] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={`Remove ${item.name}`}
          aria-label={`Remove ${item.name}`}
          onClick={onRemove}
        >
          <X className="h-2.5 w-2.5" />
        </button>
      </div>
    </div>
  );
}

function FileStagedChip({
  item,
  onRemove,
}: {
  item: ConversationAttachment;
  onRemove: () => void;
}) {
  return (
    <div
      className="flex min-h-11 max-w-full shrink-0 items-center gap-2 rounded-md border border-border bg-[hsl(var(--panel-2))] py-1.5 pl-2 pr-1.5 shell:min-h-9"
      data-staged-kind="file"
      data-testid={`staged-attachment-${item.name}`}
    >
      <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p
          className="truncate font-mono text-[11px] leading-tight text-foreground sm:text-xs"
          title={item.name}
        >
          {item.name}
        </p>
        <p className="font-mono text-[10px] tabular-nums text-muted-foreground">
          {formatAttachmentSize(item.size)}
        </p>
      </div>
      <button
        type="button"
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={`Remove ${item.name}`}
        aria-label={`Remove ${item.name}`}
        onClick={onRemove}
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

function DragActiveOverlay() {
  return (
    <div
      className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-md"
      style={{ backgroundColor: "hsl(var(--panel) / 0.72)" }}
      aria-hidden="true"
      data-testid="composer-drag-active"
    >
      <div className="mx-3 rounded-md border border-border bg-[hsl(var(--panel-2))] px-4 py-3 text-center">
        <Upload className="mx-auto h-5 w-5 text-[hsl(var(--current))]" />
        <p className="mt-2 text-xs font-medium text-foreground">
          Drop files to attach
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Images and files up to {MAX_ATTACHMENT_MB} MB
        </p>
      </div>
    </div>
  );
}

function UploadErrorBanner({ error }: { error: UploadError }) {
  return (
    <div
      className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2"
      role="alert"
      data-testid="upload-error"
    >
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-destructive">
        File too large
      </p>
      <p className="mt-1 min-w-0 break-words font-mono text-xs text-foreground">
        {error.name}
        <span className="text-muted-foreground">
          {" "}
          · {formatAttachmentSize(error.size)}
        </span>
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Attachments must be {MAX_ATTACHMENT_MB} MB or smaller.
      </p>
    </div>
  );
}

export function Composer({
  conversationId,
  model: initialModel,
  runActive,
  disabled = false,
  disabledPlaceholder,
  pauseCancel = false,
  parkedResume,
  autoFocus = false,
}: {
  conversationId: string;
  /** Conversation meta model — remembered default for the picker. */
  model: string;
  /** Server-truth run-active flag from the open thread. */
  runActive: boolean;
  /** Visible but inert — the export rewrite owns the turn. */
  disabled?: boolean;
  disabledPlaceholder?: string;
  /** Implementing loops label the cancel control Pause. */
  pauseCancel?: boolean;
  /** Parked work root: an idle send resumes it with the draft as a note. */
  parkedResume?: ParkedRootResume;
  autoFocus?: boolean;
}) {
  const { data: modelsData, isLoading: modelsLoading } = useAgentModelsQuery();
  const {
    data: transcriptionCapability,
    isError: transcriptionCapabilityError,
  } = useTranscriptionCapabilityQuery();
  const sendMessage = useSendConversationMessage();
  const cancelRun = useCancelConversationRun();
  const updateConversation = useUpdateConversation();
  const uploadAttachment = useUploadConversationAttachment(conversationId);
  const deleteAttachment = useDeleteConversationAttachment(conversationId);

  const [draft, setDraft] = useState("");
  const [model, setModel] = useState(initialModel);
  const [stagedAttachments, setStagedAttachments] = useState<
    ConversationAttachment[]
  >([]);
  const [uploadError, setUploadError] = useState<UploadError | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [explicitHeight, setExplicitHeight] = useState<number | null>(() =>
    readComposerHeight(),
  );
  const isCoarsePointer = useIsCoarsePointer();
  const isMobile = useIsMobile();

  const models = modelsData?.models ?? [];

  useEffect(() => {
    setModel(initialModel);
  }, [conversationId, initialModel]);

  const skipDraftPersistRef = useRef(true);
  const composerRootRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const paneHeight = useThreadPaneHeight(composerRootRef);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const refocusAfterSendRef = useRef(false);
  const dragDepthRef = useRef(0);
  const caretPositionRef = useRef<number | null>(null);
  const resizeDragRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
  } | null>(null);

  const onTranscript = useCallback((text: string) => {
    setDraft((prev) => {
      const inserted = insertTextAtCaret(
        prev,
        text,
        caretPositionRef.current,
        caretPositionRef.current,
      );
      queueMicrotask(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(
          inserted.selectionStart,
          inserted.selectionStart,
        );
      });
      return inserted.value;
    });
  }, []);

  const voice = useVoiceRecording({
    transcribe: transcribeAudio,
    onTranscript,
  });

  const remoteVoiceOwner = useVoiceSessionActiveOwner();
  const peerHoldsVoiceSession =
    remoteVoiceOwner !== null && remoteVoiceOwner !== "composer";

  const transcriptionUnavailable =
    transcriptionCapability?.available === false ||
    transcriptionCapabilityError;
  const micUnavailableReason = transcriptionCapabilityError
    ? "Speech model unavailable"
    : transcriptionCapability?.reason;
  const voiceState = voice.state;
  const showRecordingBar =
    voiceState === "recording" || voiceState === "review";
  const showVoiceError = voiceState === "error";
  const voiceLocked = voiceState === "transcribing";
  const voiceSessionActive = voiceState !== "idle";
  const composerBusy = sendMessage.isPending || parkedResume?.pending === true;
  // A resume note is plain text; attachments stay on the parked session.
  const resumeOnSend = parkedResume !== undefined && !runActive;
  const stagingBlocked = disabled || composerBusy || resumeOnSend;
  const attachDisabled = stagingBlocked || voiceLocked;
  const micDisabled =
    composerBusy ||
    voiceLocked ||
    voiceSessionActive ||
    peerHoldsVoiceSession ||
    transcriptionUnavailable;

  const handleVoiceStart = () => {
    if (micDisabled) return;
    if (!tryAcquire("composer")) return;
    const el = textareaRef.current;
    caretPositionRef.current =
      el && typeof el.selectionStart === "number"
        ? el.selectionStart
        : draft.length;
    voice.start();
  };

  const prevVoiceStateRef = useRef(voiceState);
  useEffect(() => {
    const prev = prevVoiceStateRef.current;
    prevVoiceStateRef.current = voiceState;
    if (prev !== "idle" && voiceState === "idle") {
      release("composer");
    }
  }, [voiceState]);

  useEffect(() => {
    return () => {
      release("composer");
    };
  }, []);

  useEffect(() => {
    skipDraftPersistRef.current = true;
    setDraft(readComposerDraft(conversationId));
    setStagedAttachments([]);
    setUploadError(null);
    dragDepthRef.current = 0;
    setDragActive(false);
  }, [conversationId]);

  useEffect(() => {
    if (skipDraftPersistRef.current) {
      skipDraftPersistRef.current = false;
      return;
    }
    const handle = window.setTimeout(() => {
      writeComposerDraft(conversationId, draft);
    }, DRAFT_PERSIST_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [conversationId, draft]);

  useEffect(() => {
    if (!refocusAfterSendRef.current || composerBusy) return;
    refocusAfterSendRef.current = false;
    textareaRef.current?.focus();
  }, [composerBusy, draft]);

  useLayoutEffect(() => {
    if (!isMobile && explicitHeight != null) {
      applyComposerExplicitHeight(
        textareaRef.current,
        explicitHeight,
        paneHeight,
      );
      return;
    }
    applyComposerAutoGrow(textareaRef.current, paneHeight);
  }, [draft, paneHeight, explicitHeight, isMobile]);

  const commitExplicitHeight = (height: number) => {
    setExplicitHeight(clampDragHeight(height, paneHeight));
  };

  const onGripPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const el = textareaRef.current;
    if (!el || paneHeight <= 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const startHeight = explicitHeight ?? appliedFieldHeight(el);
    resizeDragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight,
    };
    commitExplicitHeight(startHeight);
  };

  const onGripPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const drag = resizeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    commitExplicitHeight(drag.startHeight - (e.clientY - drag.startY));
  };

  const onGripPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const drag = resizeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    resizeDragRef.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    const el = textareaRef.current;
    if (el) writeComposerHeight(appliedFieldHeight(el));
  };

  const onGripDoubleClick = () => {
    clearComposerHeight();
    setExplicitHeight(null);
  };

  const onGripKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    const el = textareaRef.current;
    if (!el || paneHeight <= 0) return;
    e.preventDefault();
    const current = explicitHeight ?? appliedFieldHeight(el);
    const delta =
      e.key === "ArrowUp"
        ? COMPOSER_HEIGHT_ARROW_STEP_PX
        : -COMPOSER_HEIGHT_ARROW_STEP_PX;
    commitExplicitHeight(current + delta);
  };

  const onSuccessfulSend = () => {
    clearComposerDraft(conversationId);
    setDraft("");
    setStagedAttachments([]);
    setUploadError(null);
    refocusAfterSendRef.current = true;
  };

  const onModelChange = (next: string) => {
    setModel(next);
    // Always PATCH — skipping when `next === initialModel` races A→B→A while
    // the B write is in flight and leaves the server on B after invalidate.
    updateConversation.mutate(
      { id: conversationId, patch: { model: next } },
      { onError: () => setModel(initialModel) },
    );
  };

  const messageBody = () => {
    const prompt = draft.trim();
    const attachmentNames = stagedAttachments.map((item) => item.name);
    return {
      prompt,
      ...(attachmentNames.length > 0 ? { attachments: attachmentNames } : {}),
    };
  };

  // A send runs on the conversation's stored model, so it waits for a
  // model change to be stored.
  const canSubmit =
    !disabled &&
    (draft.trim().length > 0 || (!resumeOnSend && stagedAttachments.length > 0)) &&
    !composerBusy &&
    !updateConversation.isPending;
  const sendDisabled =
    disabled || !canSubmit || voiceLocked || showRecordingBar || showVoiceError;

  const send = () => {
    if (disabled || !canSubmit) return;
    if (resumeOnSend) {
      parkedResume.resume(draft.trim(), onSuccessfulSend);
      return;
    }
    sendMessage.mutate(
      { id: conversationId, body: messageBody() },
      { onSuccess: onSuccessfulSend },
    );
  };

  const stop = () => {
    if (!runActive || cancelRun.isPending) return;
    cancelRun.mutate(conversationId);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !isCoarsePointer) {
      e.preventDefault();
      send();
    }
  };

  const onAttachClick = () => {
    fileInputRef.current?.click();
  };

  const clearDrag = () => {
    dragDepthRef.current = 0;
    setDragActive(false);
  };

  const stageFiles = async (files: File[]) => {
    if (stagingBlocked || files.length === 0) return;

    for (const raw of files) {
      const file = ensureAttachmentFileName(raw);
      try {
        setUploadError(null);
        const meta = await uploadAttachment.mutateAsync(file);
        setStagedAttachments((prev) => [...prev, meta]);
      } catch {
        setUploadError({ name: file.name, size: file.size });
      }
    }
  };

  const onFileInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    e.target.value = "";
    if (!files?.length) return;
    await stageFiles(Array.from(files));
  };

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const files = filesFromDataTransfer(e.clipboardData);
    if (files.length === 0) return;
    e.preventDefault();
    void stageFiles(files);
  };

  const onDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (stagingBlocked || !dataTransferHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const onDragLeave = () => {
    // dragleave often has an empty dataTransfer; still pair with enter depth.
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (stagingBlocked || !dataTransferHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    clearDrag();
    if (stagingBlocked || !dataTransferHasFiles(e.dataTransfer)) return;
    const files = filesFromDataTransfer(e.dataTransfer);
    if (files.length === 0) return;
    e.preventDefault();
    void stageFiles(files);
  };

  const removeStagedAttachment = async (name: string) => {
    await deleteAttachment.mutateAsync(name);
    setStagedAttachments((prev) => prev.filter((item) => item.name !== name));
  };

  const sendLabel = resumeOnSend ? "Resume" : runActive ? "Steer" : "Send";
  const sendTitle = resumeOnSend
    ? "Resume through the queue with this message for the next coordinator"
    : sendLabel;
  const messagePlaceholder = resumeOnSend
    ? "Parked. Resume with a message for the next coordinator"
    : "Message the agent";
  const cancelLabel = pauseCancel ? "Pause" : "Stop";

  return (
    <div
      ref={composerRootRef}
      className="relative shrink-0 border-t border-border bg-card px-3 py-3"
      data-testid="conversation-composer"
      data-composer-disabled={disabled ? "true" : undefined}
      onPaste={onPaste}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {!isMobile ? (
        <button
          type="button"
          aria-label="Resize composer"
          data-testid="composer-resize-grip"
          className="absolute left-1/2 top-0 z-20 flex h-3 w-12 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize items-center justify-center touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerDown={onGripPointerDown}
          onPointerMove={onGripPointerMove}
          onPointerUp={onGripPointerUp}
          onDoubleClick={onGripDoubleClick}
          onKeyDown={onGripKeyDown}
        >
          <span
            aria-hidden
            className="h-1 w-8 rounded-full bg-[hsl(var(--rail-lit))]"
          />
        </button>
      ) : null}
      <div className={cn("mx-auto w-full min-w-0", READING_MEASURE_CLASS)}>
        <div
          className={cn(
            "relative flex flex-col gap-2 rounded-md",
            dragActive &&
              cn(
                "border-2 border-dashed border-[hsl(var(--current))]",
                currentGlow,
              ),
          )}
        >
        {dragActive ? <DragActiveOverlay /> : null}

        {uploadError ? <UploadErrorBanner error={uploadError} /> : null}

        {stagedAttachments.length > 0 ? (
          <div
            className="flex flex-wrap gap-2"
            aria-label="Staged attachments"
            data-testid="staged-attachments"
          >
            {stagedAttachments.map((item) =>
              isImageMime(item.mimeType) ? (
                <ImageStagedChip
                  key={item.name}
                  item={item}
                  conversationId={conversationId}
                  onRemove={() => void removeStagedAttachment(item.name)}
                />
              ) : (
                <FileStagedChip
                  key={item.name}
                  item={item}
                  onRemove={() => void removeStagedAttachment(item.name)}
                />
              ),
            )}
          </div>
        ) : null}

        <input
          ref={fileInputRef}
          type="file"
          className="sr-only"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => void onFileInputChange(e)}
        />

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
        ) : (
          <>
            <div className="w-full">
              {voiceLocked ? (
                <VoiceTranscribingField />
              ) : (
                <Textarea
                  ref={textareaRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder={
                    disabled
                      ? (disabledPlaceholder ?? messagePlaceholder)
                      : messagePlaceholder
                  }
                  title={
                    isCoarsePointer
                      ? "Enter for a new line"
                      : "Enter to send, Shift+Enter for a newline"
                  }
                  aria-label="Message the agent"
                  autoFocus={autoFocus}
                  disabled={disabled || composerBusy}
                  className="min-h-[44px] w-full resize-none overflow-y-auto"
                />
              )}
            </div>

            <div
              className="flex flex-wrap items-center gap-2"
              data-testid="composer-control-row"
            >
              <div className="flex items-center gap-2">
                <Select
                  value={model}
                  onValueChange={onModelChange}
                  disabled={
                    disabled || modelsLoading || models.length === 0 || runActive
                  }
                >
                  <SelectTrigger
                    aria-label="Model"
                    className="h-11 w-auto min-w-[8rem] font-mono text-xs shell:h-9"
                  >
                    <SelectValue
                      placeholder={
                        modelsLoading ? "Loading models…" : "Select a model"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {models.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.displayName}
                      </SelectItem>
                    ))}
                    {model && !models.some((entry) => entry.id === model) ? (
                      <SelectItem value={model}>{model}</SelectItem>
                    ) : null}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className={cn(
                    "h-11 w-11 shrink-0 bg-[hsl(var(--panel))] hover:border-[hsl(var(--rail-lit))] shell:h-9 shell:w-9",
                    voiceLocked && "opacity-50",
                  )}
                  title="Attach files"
                  aria-label="Attach files"
                  disabled={disabled || attachDisabled}
                  onClick={onAttachClick}
                >
                  <Paperclip className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className={cn(
                    "h-11 w-11 shrink-0 bg-[hsl(var(--panel))] hover:border-[hsl(var(--rail-lit))] shell:h-9 shell:w-9",
                    voiceLocked && "opacity-50",
                  )}
                  title={
                    transcriptionUnavailable && micUnavailableReason
                      ? micUnavailableReason
                      : "Dictate message"
                  }
                  aria-label="Dictate message"
                  disabled={disabled || micDisabled}
                  data-testid="voice-mic-button"
                  onClick={handleVoiceStart}
                >
                  <Mic className="h-4 w-4" />
                </Button>
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-2">
                {runActive && !disabled ? (
                  <>
                    <Button
                      size="icon"
                      variant="primary"
                      className="h-11 w-11 shrink-0 shell:h-9 shell:w-9"
                      onClick={send}
                      disabled={sendDisabled}
                      title={sendTitle}
                      aria-label={sendLabel}
                    >
                      <Send className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant={pauseCancel ? "default" : "destructive"}
                      className="h-11 w-11 shrink-0 shell:h-9 shell:w-9"
                      onClick={stop}
                      disabled={cancelRun.isPending}
                      title={cancelLabel}
                      aria-label={cancelLabel}
                      data-testid={pauseCancel ? "composer-pause" : "composer-stop"}
                    >
                      {pauseCancel ? (
                        <Pause className="h-4 w-4" />
                      ) : (
                        <Square className="h-3.5 w-3.5 fill-current" />
                      )}
                    </Button>
                  </>
                ) : (
                  <Button
                    size="icon"
                    variant="primary"
                    className="h-11 w-11 shrink-0 shell:h-9 shell:w-9"
                    onClick={send}
                    disabled={sendDisabled}
                    title={sendTitle}
                    aria-label={sendLabel}
                  >
                    {resumeOnSend ? (
                      <Play className="h-4 w-4" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
        </div>
      </div>
    </div>
  );
}
