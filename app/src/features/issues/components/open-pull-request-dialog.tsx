import { useEffect, useId, useState, type FormEvent } from "react";
import type { IssueRecord } from "@server/schemas";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogField,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOpenStoryPullRequest } from "../api/open-story-pull-request";

export type OpenPullRequestStory = Pick<
  Extract<IssueRecord, { kind: "story" }>,
  "id" | "title" | "prDescription"
>;

export interface OpenPullRequestDialogProps {
  open: boolean;
  story: OpenPullRequestStory;
  projectId: string;
  onOpenChange: (open: boolean) => void;
}

function OpenPullRequestDialogBody({
  story,
  isPending,
  error,
  onClose,
  onSubmit,
}: {
  story: OpenPullRequestStory;
  isPending: boolean;
  error: Error | null;
  onClose: () => void;
  onSubmit: (description: string) => void;
}) {
  const [description, setDescription] = useState(
    () => story.prDescription ?? "",
  );
  const descriptionId = useId();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    onSubmit(description);
  };

  return (
    <DialogContent
      data-testid="open-pr-dialog"
      className="inset-0 left-0 top-0 flex h-[100dvh] max-h-[100dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col overflow-hidden rounded-none border-0 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:inset-auto sm:left-1/2 sm:top-1/2 sm:h-auto sm:max-h-[min(calc(100dvh-2rem),40rem)] sm:w-full sm:max-w-[72ch] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg sm:border sm:p-5"
    >
      <form
        onSubmit={handleSubmit}
        className="flex min-h-0 flex-1 flex-col gap-3"
      >
        <DialogHeader className="shrink-0 text-left">
          <DialogTitle>Open pull request</DialogTitle>
          <DialogDescription data-testid="open-pr-story-title">
            {story.title}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain px-1 py-0.5">
          <DialogField className="min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] sm:flex-none sm:grid-rows-none">
            <Label htmlFor={descriptionId}>Description</Label>
            <Textarea
              id={descriptionId}
              data-testid="open-pr-description"
              value={description}
              disabled={isPending}
              onChange={(event) => setDescription(event.target.value)}
              rows={5}
              className="min-h-[8rem] resize-none sm:resize-y"
            />
          </DialogField>
        </div>
        {error ? (
          <p
            role="alert"
            data-testid="open-pr-error"
            className="shrink-0 text-sm text-destructive"
          >
            {error.message}
          </p>
        ) : null}
        <DialogFooter className="shrink-0 border-t border-border pt-3">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={isPending}
            data-testid="open-pr-cancel"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="current"
            disabled={isPending}
            aria-busy={isPending || undefined}
            data-testid="open-pr-confirm"
          >
            {isPending ? "Opening…" : "Open pull request"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** Dialog to open a draft pull request for a Story with an editable description. */
export function OpenPullRequestDialog({
  open,
  story,
  projectId,
  onOpenChange,
}: OpenPullRequestDialogProps) {
  const openPr = useOpenStoryPullRequest(projectId);
  const { reset } = openPr;

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && openPr.isPending) return;
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {open ? (
        <OpenPullRequestDialogBody
          key={story.id}
          story={story}
          isPending={openPr.isPending}
          error={openPr.error}
          onClose={() => handleOpenChange(false)}
          onSubmit={(description) => {
            openPr.mutate(
              { id: story.id, description },
              { onSuccess: () => onOpenChange(false) },
            );
          }}
        />
      ) : null}
    </Dialog>
  );
}
