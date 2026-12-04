import { useState, type ComponentProps } from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils/cn";
import { attachmentApiImageProps } from "@/features/issues/lib/attachments";

/** Image thumbnail button that opens the full-size image in a dialog. */
export function AttachmentImagePreview({
  src,
  name,
  className,
  ...buttonProps
}: {
  src: string;
  name: string;
} & Omit<ComponentProps<"button">, "type" | "onClick" | "children">) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={cn(
          "relative shrink-0 overflow-hidden rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
        onClick={() => setOpen(true)}
        title={name}
        aria-label={name}
        {...buttonProps}
      >
        <img
          src={src}
          alt=""
          {...attachmentApiImageProps(src)}
          className="h-full w-full object-cover"
        />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-auto max-w-[min(96vw,80rem)] p-3">
          <DialogTitle className="sr-only">{name}</DialogTitle>
          <img
            src={src}
            alt=""
            className="max-h-[85vh] w-auto max-w-full rounded-md"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
