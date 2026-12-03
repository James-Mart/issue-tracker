import { useState } from "react";
import { CloudUpload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePublishComment } from "../api/mutations";

const PUBLISH_LABEL = "Publish to GitHub";

/** Icon button that posts one review comment to the pull request after a confirm. */
export function PublishCommentButton({
  reviewId,
  commentId,
}: {
  reviewId: string;
  commentId: string;
}) {
  const [open, setOpen] = useState(false);
  const publish = usePublishComment(reviewId);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="shrink-0 text-muted-foreground"
        aria-label={PUBLISH_LABEL}
        title={PUBLISH_LABEL}
        data-testid="comment-publish"
        disabled={publish.isPending}
        onClick={() => setOpen(true)}
      >
        <CloudUpload aria-hidden />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent data-testid="comment-publish-dialog">
          <DialogHeader>
            <DialogTitle>Publish comment to GitHub?</DialogTitle>
            <DialogDescription>
              This posts the comment on the pull request as your GitHub account.
              It will be publicly visible.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="current"
              data-testid="comment-publish-confirm"
              onClick={() => {
                setOpen(false);
                publish.mutate(commentId);
              }}
            >
              Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
