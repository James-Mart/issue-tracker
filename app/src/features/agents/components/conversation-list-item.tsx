import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import type { ConversationListItem as ConversationRow } from "@server/schemas";
import { StoredModelIdLabel } from "@/components/stored-model-id-label";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { currentGlow } from "@/components/ui/overlay-surfaces";
import { useIsCoarsePointer } from "@/hooks/use-coarse-pointer";
import { cn } from "@/lib/utils/cn";
import { useUpdateConversation } from "../api/mutations";
import { CHAT_PATH } from "../lib/links";
import { useAgentsUiStore } from "../store/use-agents-ui-store";

/** Pulsing current-hue dot for a roster row with an in-flight run. */
export function RosterActiveRunIndicator({
  activeRun,
}: {
  activeRun: boolean;
}) {
  if (!activeRun) return null;
  return (
    <span
      role="status"
      aria-label="Running"
      data-testid="roster-active-run"
      className={cn(
        "ml-0.5 h-[7px] w-[7px] shrink-0 rounded-full bg-[hsl(var(--current))] motion-safe:animate-live-dot",
        currentGlow,
      )}
    />
  );
}

export function ConversationListItem({
  conversation,
  projectTitle,
  isSelected,
  onSelect,
}: {
  conversation: ConversationRow;
  projectTitle: string;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const renamingId = useAgentsUiStore((s) => s.renamingId);
  const startRename = useAgentsUiStore((s) => s.startRename);
  const clearRename = useAgentsUiStore((s) => s.clearRename);
  const requestDelete = useAgentsUiStore((s) => s.requestDelete);
  const { conversationId } = useParams<{ conversationId?: string }>();
  const navigate = useNavigate();
  const selectedConversationId = conversationId ?? null;
  const updateConversation = useUpdateConversation();
  const isCoarsePointer = useIsCoarsePointer();

  const isRenaming = renamingId === conversation.id;
  const [draft, setDraft] = useState(conversation.title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isRenaming) {
      setDraft(conversation.title);
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isRenaming, conversation.title]);

  const archiveConversation = () => {
    updateConversation.mutate(
      { id: conversation.id, patch: { archived: true } },
      {
        onSuccess: () => {
          if (selectedConversationId === conversation.id) {
            navigate(CHAT_PATH);
          }
        },
      },
    );
  };

  const unarchiveConversation = () => {
    updateConversation.mutate({
      id: conversation.id,
      patch: { archived: false },
    });
  };

  const commitRename = () => {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === conversation.title) {
      clearRename();
      return;
    }
    updateConversation.mutate(
      { id: conversation.id, patch: { title: trimmed } },
      { onSettled: () => clearRename() },
    );
  };

  return (
    <div
      className={cn(
        "group flex items-center gap-1 border-b border-border px-2 py-1",
        isSelected && "bg-accent/40",
        conversation.archived && "opacity-60",
      )}
    >
      {isRenaming ? (
        <form
          className="min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            commitRename();
          }}
        >
          <Input
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === "Escape") clearRename();
            }}
            className="h-8"
            disabled={updateConversation.isPending}
            aria-label="Conversation title"
          />
        </form>
      ) : (
        <button
          type="button"
          onClick={onSelect}
          className={cn(
            "min-w-0 flex-1 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent/60",
            isSelected && "hover:bg-accent/60",
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-sm font-medium text-foreground",
                conversation.archived && "text-muted-foreground",
              )}
            >
              {conversation.title}
            </span>
            <RosterActiveRunIndicator activeRun={conversation.activeRun} />
          </span>
          <span className="block truncate font-mono text-[11px] text-muted-foreground">
            {projectTitle} ·{" "}
            <StoredModelIdLabel
              id={conversation.model}
              className="text-[11px]"
            />
            {conversation.archived ? " · archived" : ""}
          </span>
        </button>
      )}

      {!isRenaming ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size={isCoarsePointer ? "icon" : "icon-sm"}
              className={cn(
                "shrink-0 transition-opacity",
                isCoarsePointer
                  ? "h-11 w-11 opacity-100"
                  : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 data-[state=open]:opacity-100",
              )}
              title="Conversation actions"
              onClick={(event) => event.stopPropagation()}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => startRename(conversation.id)}>
              <Pencil className="h-4 w-4" />
              Rename
            </DropdownMenuItem>
            {conversation.archived ? (
              <DropdownMenuItem onClick={unarchiveConversation}>
                <ArchiveRestore className="h-4 w-4" />
                Unarchive
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={archiveConversation}>
                <Archive className="h-4 w-4" />
                Archive
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={() => requestDelete(conversation.id)}
            >
              <Trash2 className="h-4 w-4" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
