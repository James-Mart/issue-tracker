import { useState } from "react";
import { ShellInlineFault, ShellLoadingState } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useOutlineMockupStackQuery,
  useStartOutlineMockupStack,
  useStopOutlineMockupStack,
} from "../api/outline-mockups";
import { OutlineMockupsStack } from "./outline-mockups-stack";

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function StorybookStack({ effortId }: { effortId: string }) {
  const stack = useOutlineMockupStackQuery(effortId, { refetchInterval: 3000 });
  const start = useStartOutlineMockupStack(effortId);
  const stop = useStopOutlineMockupStack(effortId);
  const [actionError, setActionError] = useState<string | null>(null);
  const status = stack.data;

  if (stack.isLoading && !status) return <ShellLoadingState label="Loading Storybook" />;
  if (!status) {
    return (
      <ShellInlineFault
        message={errorText(stack.error, "Storybook status failed to load.")}
        hint="Reload the effort to read the stack again."
      />
    );
  }
  return (
    <>
      {actionError && status.phase !== "failed" ? (
        <ShellInlineFault message={actionError} hint="The stack was not changed." />
      ) : null}
      <OutlineMockupsStack
        status={status}
        pending={start.isPending || stop.isPending}
        onStart={() => {
          setActionError(null);
          start.mutate(undefined, {
            onError: (err) => setActionError(errorText(err, "The mockups stack did not start.")),
          });
        }}
        onStop={() => {
          setActionError(null);
          stop.mutate(undefined, {
            onError: (err) => setActionError(errorText(err, "The mockups stack did not stop.")),
          });
        }}
      />
    </>
  );
}

/** Launch Storybook: start, open, and stop the outline's mockups stack. */
export function LaunchStorybookButton({ effortId }: { effortId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="effort-launch-storybook"
        onClick={() => setOpen(true)}
      >
        Launch Storybook
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl" data-testid="effort-storybook-dialog">
          <DialogHeader>
            <DialogTitle>Storybook</DialogTitle>
            <DialogDescription className="sr-only">
              The mockups stack for this effort&apos;s outline.
            </DialogDescription>
          </DialogHeader>
          {open ? <StorybookStack effortId={effortId} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
