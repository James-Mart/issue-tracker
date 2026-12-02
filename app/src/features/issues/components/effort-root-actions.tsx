import { useEnqueueWorkRoot, useResumeParkedWorkRoot } from "../api/mutations";
import type {
  LifecycleAction,
  LifecycleImmediateEffect,
  LifecycleRoot,
} from "../lib/effort-lifecycle";
import { LifecycleActionButton } from "./effort-stage-strip";
import { usePauseWorkRoot, useResumePausedWorkRoot } from "./queue-pause-resume-control";

/** Effects that act on the Effort's current root. */
export type RootEffect = Extract<LifecycleImmediateEffect, "queue-root" | "pause-root" | "resume-root">;

export function rootEffectOf(action: LifecycleAction): RootEffect | undefined {
  const { destination } = action;
  if (destination.kind !== "immediate") return undefined;
  switch (destination.effect) {
    case "queue-root":
    case "pause-root":
    case "resume-root":
      return destination.effect;
    default:
      return undefined;
  }
}

type RootButtonProps = { action: LifecycleAction; rootId: string };

function QueueRootButton({ action, rootId }: RootButtonProps) {
  const enqueue = useEnqueueWorkRoot(rootId);
  return (
    <LifecycleActionButton
      action={action}
      pending={enqueue.isPending}
      onAction={() => enqueue.mutate()}
    />
  );
}

function PauseRootButton({ action, rootId }: RootButtonProps) {
  const { target, busy, pause } = usePauseWorkRoot(rootId);
  return (
    <LifecycleActionButton action={action} pending={busy || target === undefined} onAction={pause} />
  );
}

function ResumePausedRootButton({ action, rootId }: RootButtonProps) {
  const { session, busy, resume } = useResumePausedWorkRoot(rootId);
  return (
    <LifecycleActionButton
      action={action}
      pending={busy || session === undefined}
      onAction={resume}
    />
  );
}

function ResumeParkedRootButton({ action, rootId }: RootButtonProps) {
  const resume = useResumeParkedWorkRoot(rootId);
  return (
    <LifecycleActionButton
      action={action}
      pending={resume.isPending}
      onAction={() => resume.mutate()}
    />
  );
}

/**
 * Queue, Pause, or Resume on the current root, as the Cockpit runs them:
 * Pause cancels the live coordinator turn, and Resume continues a paused
 * coordinator or puts a parked root first in the queue.
 */
export function RootEffectButton({
  action,
  effect,
  root,
}: {
  action: LifecycleAction;
  effect: RootEffect;
  root: LifecycleRoot;
}) {
  const props = { action, rootId: root.id };
  if (effect === "queue-root") return <QueueRootButton {...props} />;
  if (effect === "pause-root") return <PauseRootButton {...props} />;
  return root.state === "parked" ? (
    <ResumeParkedRootButton {...props} />
  ) : (
    <ResumePausedRootButton {...props} />
  );
}
