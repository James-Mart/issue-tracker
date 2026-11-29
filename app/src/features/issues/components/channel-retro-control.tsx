import type { ChannelSessionListItem } from "@server/schemas";
import type { ImplementingWorkRoot } from "@server/services/implementing-launch";
import { Button } from "@/components/ui/button";
import { useSendConversationMessage } from "@/features/agents/api/mutations";
import { retroSessionMessage } from "../lib/retro-launch";

/** Secondary header action to kick off retro on a finished implementing session. */
export function ChannelRetroControl({
  session,
  workRoot,
}: {
  session: ChannelSessionListItem;
  workRoot: ImplementingWorkRoot;
}) {
  const sendMessage = useSendConversationMessage();

  if (session.activeRun) return null;

  const startRetro = () => {
    if (sendMessage.isPending) return;
    sendMessage.mutate({
      id: session.id,
      body: { prompt: retroSessionMessage(workRoot.id, workRoot.title) },
    });
  };

  return (
    <div className="flex min-w-0 items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={sendMessage.isPending}
        data-testid="channel-retro"
        onClick={startRetro}
      >
        {sendMessage.isPending ? "Starting…" : "Retro"}
      </Button>
    </div>
  );
}
