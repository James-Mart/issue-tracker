import { useState } from "react";
import { MessageSquarePlus } from "lucide-react";
import { FIELD_LABELS } from "@server/fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogField,
  DialogFields,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCreateFollowUpEffort } from "@/features/issues/lib/use-create-follow-up-effort";
import { ADD_EFFORT_HELPER } from "@/features/issues/lib/story-append-actions";

export function ReviewFollowUpEffortButton({
  projectId,
  disabled,
}: {
  projectId: string;
  disabled?: boolean;
}) {
  const { createFollowUpEffort, isPending: pending } = useCreateFollowUpEffort(projectId);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");

  const trimmedTitle = title.trim();

  const close = () => {
    setOpen(false);
    setTitle("");
  };

  const submitFollowUpEffort = async () => {
    if (pending) return;
    await createFollowUpEffort(trimmedTitle);
    close();
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="shrink-0"
        disabled={disabled || pending}
        data-testid="review-follow-up-effort"
        aria-describedby="review-follow-up-effort-helper"
        onClick={() => setOpen(true)}
      >
        <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden />
        Follow-up effort
      </Button>
      <p
        id="review-follow-up-effort-helper"
        className="sr-only"
      >
        {ADD_EFFORT_HELPER}
      </p>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent data-testid="review-follow-up-effort-dialog">
          <DialogHeader>
            <DialogTitle>New follow-up effort</DialogTitle>
            <DialogDescription>{ADD_EFFORT_HELPER}</DialogDescription>
          </DialogHeader>
          <DialogFields>
            <DialogField>
              <Label htmlFor="review-follow-up-effort-title">{FIELD_LABELS.title}</Label>
              <Input
                id="review-follow-up-effort-title"
                value={title}
                autoFocus
                data-testid="review-follow-up-effort-title"
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && trimmedTitle && !pending) {
                    event.preventDefault();
                    void submitFollowUpEffort();
                  }
                }}
              />
            </DialogField>
          </DialogFields>
          <DialogFooter>
            <Button type="button" onClick={close}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              data-testid="review-follow-up-effort-confirm"
              disabled={!trimmedTitle || pending}
              onClick={() => void submitFollowUpEffort()}
            >
              Create effort
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
