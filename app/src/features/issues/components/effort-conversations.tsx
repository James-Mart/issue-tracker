import { useMemo, useState } from "react";
import type { ChannelSessionListItem, ConversationChannel } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { ShellLoadingState } from "@/app/shell-state";
import { ConversationThread } from "@/features/agents/components/conversation-thread";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { StartedChannelSession } from "../api/channel-sessions";
import { useChannelSessionsQuery } from "../api/queries";
import type { LifecycleStage } from "../lib/effort-lifecycle";
import { conversationLabels, STAGE_LABELS } from "../lib/effort-stage";
import { isOutlineChannel } from "../lib/outline-session-role";
import { NewPlanningSessionDialog } from "./outline-new-planning-session";

/** Which conversation the slide-over opens on, and whether its composer takes focus. */
export type ConversationsTarget = { sessionId?: string; focusComposer?: boolean };

const NEW_SESSION_VALUE = "__new-session-from-brief__";

type SessionMeta = Pick<ChannelSessionListItem, "id" | "title" | "model" | "activeRun"> & {
  /** One of the Effort's outline channels, or its current root's `implementing`. */
  channel: ConversationChannel;
};

function onChannel(sessions: ChannelSessionListItem[], channel: ConversationChannel): SessionMeta[] {
  return sessions.map((session) => ({ ...session, channel }));
}

/**
 * Title, model, and live run of each conversation on the Effort's outline
 * channels and, on Work root, its current root's implementing channel.
 */
function useEffortSessionMetas(
  effort: EffortDetail,
  stage: LifecycleStage,
): Map<string, SessionMeta> | undefined {
  const rootId = stage.stage === "workRoot" ? effort.lifecycle.root?.id : undefined;
  const planning = useChannelSessionsQuery(effort.id, "planning");
  const decomposition = useChannelSessionsQuery(effort.id, "decomposition");
  const mockups = useChannelSessionsQuery(effort.id, "mockups");
  const implementing = useChannelSessionsQuery(rootId ?? "", "implementing", {
    enabled: rootId !== undefined,
  });
  return useMemo(() => {
    if (!planning.data || !decomposition.data || !mockups.data) return undefined;
    if (rootId !== undefined && !implementing.data) return undefined;
    const all = [
      ...onChannel(planning.data, "planning"),
      ...onChannel(decomposition.data, "decomposition"),
      ...onChannel(mockups.data, "mockups"),
      ...onChannel(implementing.data ?? [], "implementing"),
    ];
    return new Map(all.map((session) => [session.id, session]));
  }, [rootId, planning.data, decomposition.data, mockups.data, implementing.data]);
}

/** The requested session, else the stage's live one, else its newest open one. */
function initialSession(
  stage: LifecycleStage,
  metas: Map<string, SessionMeta>,
  requested: string | undefined,
): string | undefined {
  const { sessions } = stage;
  if (requested) return requested;
  const live = sessions.find((session) => metas.get(session.conversationId)?.activeRun);
  if (live) return live.conversationId;
  for (let i = sessions.length - 1; i >= 0; i--) {
    if (!sessions[i].archived) return sessions[i].conversationId;
  }
  return sessions.at(-1)?.conversationId;
}

function ConversationsBody({
  effort,
  stage,
  target,
  metas,
}: {
  effort: EffortDetail;
  stage: LifecycleStage;
  target: ConversationsTarget;
  metas: Map<string, SessionMeta>;
}) {
  const [selectedId, setSelectedId] = useState(() =>
    initialSession(stage, metas, target.sessionId),
  );
  const [started, setStarted] = useState<StartedChannelSession | undefined>();
  const [briefOpen, setBriefOpen] = useState(false);
  const labels = conversationLabels(stage.sessions);
  const newest = [...stage.sessions].reverse();
  const offersBrief =
    stage.stage === "outline" && effort.outline !== undefined && !effort.archived;
  const owned = stage.sessions.find((session) => session.conversationId === selectedId);
  const listed = selectedId ? metas.get(selectedId) : undefined;
  // A session just started from a brief may not be in either list yet.
  const meta = listed ?? (started?.id === selectedId ? started : undefined);
  // A brief starts a planning session.
  const channel = listed?.channel ?? "planning";
  // A live run on another of the Effort's outline channels holds this
  // composer. Two shaping decomposers share `decomposition`, and each takes
  // a prompt while the other runs.
  const busy =
    isOutlineChannel(channel) &&
    [...metas.values()].some(
      (other) => other.activeRun && isOutlineChannel(other.channel) && other.channel !== channel,
    );

  const onStarted = (session: StartedChannelSession) => {
    setStarted(session);
    setSelectedId(session.id);
  };

  return (
    <>
      <Select
        value={selectedId ?? ""}
        onValueChange={(next) => {
          if (next === NEW_SESSION_VALUE) setBriefOpen(true);
          else setSelectedId(next);
        }}
      >
        <SelectTrigger
          className="h-8 shrink-0 text-xs"
          aria-label="Conversation"
          data-testid="effort-conversations-select"
        >
          <SelectValue placeholder="Select a conversation">
            {selectedId ? (labels.get(selectedId) ?? started?.title) : undefined}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {newest.map((session) => (
            <SelectItem key={session.conversationId} value={session.conversationId}>
              {labels.get(session.conversationId)}
              {session.archived ? (
                <span className="text-muted-foreground"> · archived</span>
              ) : null}
            </SelectItem>
          ))}
          {started && !owned ? <SelectItem value={started.id}>{started.title}</SelectItem> : null}
          {offersBrief ? (
            <>
              <SelectSeparator />
              <SelectItem value={NEW_SESSION_VALUE} data-testid="effort-conversations-new-brief">
                New session from a brief…
              </SelectItem>
            </>
          ) : null}
        </SelectContent>
      </Select>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border">
        {selectedId && meta ? (
          <ConversationThread
            key={selectedId}
            conversationId={selectedId}
            meta={{ title: meta.title, model: meta.model }}
            hideComposer={owned?.archived === true || effort.archived}
            composerDisabled={busy}
            composerDisabledPlaceholder="Wait for the live run on this effort to finish."
            autoFocusComposer={target.focusComposer === true && selectedId === target.sessionId}
          />
        ) : null}
      </div>
      {offersBrief ? (
        <NewPlanningSessionDialog
          effortId={effort.id}
          bodyVersion={effort.outline?.version}
          open={briefOpen}
          onOpenChange={setBriefOpen}
          onStarted={onStarted}
        />
      ) : null}
    </>
  );
}

function LoadedConversations(props: {
  effort: EffortDetail;
  stage: LifecycleStage;
  target: ConversationsTarget;
}) {
  const metas = useEffortSessionMetas(props.effort, props.stage);
  if (!metas) return <ShellLoadingState label="Loading conversations…" />;
  return <ConversationsBody {...props} metas={metas} />;
}

/** One right-hand slide-over of the stage's conversations; full screen on a phone. */
export function EffortConversationsSheet({
  effort,
  stage,
  target,
  onClose,
}: {
  effort: EffortDetail;
  stage: LifecycleStage;
  /** Open while set. */
  target: ConversationsTarget | undefined;
  onClose: () => void;
}) {
  return (
    <Sheet open={target !== undefined} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent
        className="flex w-full max-w-none flex-col gap-3 p-4 shell:w-[min(40rem,92vw)] shell:max-w-none"
        data-testid="effort-conversations"
        onOpenAutoFocus={(event) => {
          if (target?.focusComposer) event.preventDefault();
        }}
      >
        <SheetTitle className="pr-8 font-display text-sm tracking-[0.04em]">
          Conversations · {STAGE_LABELS[stage.stage]}
        </SheetTitle>
        <SheetDescription className="sr-only">
          Transcripts of the agents this stage owns.
        </SheetDescription>
        {target ? <LoadedConversations effort={effort} stage={stage} target={target} /> : null}
      </SheetContent>
    </Sheet>
  );
}

/** Opens the slide-over; shown only when the stage owns a conversation. */
export function EffortConversationsButton({
  stage,
  onOpen,
}: {
  stage: LifecycleStage;
  onOpen: () => void;
}) {
  if (stage.sessions.length === 0) return null;
  return (
    <div className="border-t border-border pt-3">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="px-0 font-mono text-[11px] text-muted-foreground hover:bg-transparent hover:text-foreground"
        data-testid="effort-conversations-open"
        onClick={onOpen}
      >
        Conversations ({stage.sessions.length})
      </Button>
    </div>
  );
}
