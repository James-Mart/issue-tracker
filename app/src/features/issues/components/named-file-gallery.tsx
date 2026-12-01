import type { ReactNode } from "react";
import { useState } from "react";
import { ChevronLeft, ChevronRight, Download, Paperclip } from "lucide-react";
import type { Attachment } from "@server/services/attachments";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils/cn";
import {
  attachmentApiImageProps,
  formatAttachmentSize,
  isImageMime,
} from "../lib/attachments";
import { SETTINGS_HEADING_CLASS } from "./detail-section";

function cycleImageIndex(index: number, delta: number, length: number): number {
  return (index + delta + length) % length;
}

export function DownloadLink({
  href,
  name,
  className,
}: {
  href: string;
  name: string;
  className?: string;
}) {
  const label = `Download ${name}`;
  return (
    <a
      href={href}
      download={name}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground",
        className,
      )}
      title={label}
      aria-label={label}
    >
      <Download className="h-3.5 w-3.5" />
    </a>
  );
}

export function NamedFileThumb({
  href,
  item,
  isActive,
  onOpen,
  extra,
}: {
  href: string;
  item: Attachment;
  isActive: boolean;
  onOpen: () => void;
  extra?: ReactNode;
}) {
  return (
    <article className="flex w-[5rem] shrink-0 flex-col gap-0.5 sm:w-[7.25rem] sm:gap-1">
      <button
        type="button"
        className={cn(
          "h-[4.25rem] w-[4.25rem] shrink-0 overflow-hidden rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-28 sm:w-28",
          isActive && "ring-2 ring-[hsl(var(--current))]",
        )}
        onClick={onOpen}
        aria-label={`View ${item.name}`}
        aria-current={isActive ? "true" : undefined}
      >
        <img
          src={href}
          alt=""
          {...attachmentApiImageProps(href)}
          className="h-full w-full object-cover"
        />
      </button>
      <div className="min-w-0">
        <p
          className="truncate font-mono text-[9px] leading-tight text-foreground sm:text-[10px]"
          title={item.name}
        >
          {item.name}
        </p>
        <p className="font-mono text-[9px] tabular-nums text-muted-foreground sm:text-[10px]">
          {formatAttachmentSize(item.size)}
        </p>
      </div>
      <div className="flex items-center justify-end gap-0.5">
        <DownloadLink href={href} name={item.name} className="h-6 w-6 sm:h-7 sm:w-7" />
        {extra}
      </div>
    </article>
  );
}

export function NamedFileLightbox({
  href,
  images,
  item,
  index,
  onClose,
  onShow,
  extra,
}: {
  href: string;
  images: Attachment[];
  item: Attachment;
  index: number;
  onClose: () => void;
  onShow: (index: number) => void;
  extra?: ReactNode;
}) {
  const count = images.length;
  const showPrev = () => onShow(cycleImageIndex(index, -1, count));
  const showNext = () => onShow(cycleImageIndex(index, 1, count));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="w-[min(96vw,80rem)] max-w-[min(96vw,80rem)] gap-3 p-4 sm:p-5"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            showPrev();
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            showNext();
          }
        }}
      >
        <DialogTitle className="min-w-0 truncate pr-8 font-mono text-sm font-medium">
          {item.name}
        </DialogTitle>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="shrink-0 rounded-full"
            aria-label="Previous image"
            onClick={showPrev}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <img
            src={href}
            alt=""
            className="mx-auto max-h-[70vh] min-w-0 flex-1 rounded-md object-contain"
          />
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="shrink-0 rounded-full"
            aria-label="Next image"
            onClick={showNext}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {index + 1} / {count} · {formatAttachmentSize(item.size)}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <a href={href} download={item.name}>
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
            </Button>
            {extra}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function NamedFileRow({
  href,
  item,
  extra,
}: {
  href: string;
  item: Attachment;
  extra?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-2 border-t border-border py-2 text-sm first:border-t-0 first:pt-0 last:pb-0">
      <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span
        className="min-w-0 flex-1 truncate font-mono text-[13px]"
        title={item.name}
      >
        {item.name}
      </span>
      <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
        {formatAttachmentSize(item.size)}
      </span>
      <DownloadLink href={href} name={item.name} className="h-7 w-7" />
      {extra}
    </li>
  );
}

export function NamedFileGroups({
  items,
  hrefFor,
  thumbExtra,
  rowExtra,
  lightboxExtra,
}: {
  items: Attachment[];
  hrefFor: (item: Attachment) => string;
  thumbExtra?: (item: Attachment) => ReactNode;
  rowExtra?: (item: Attachment) => ReactNode;
  lightboxExtra?: (item: Attachment) => ReactNode;
}) {
  const [openName, setOpenName] = useState<string | null>(null);
  const images = items.filter((item) => isImageMime(item.mime));
  const others = items.filter((item) => !isImageMime(item.mime));
  const openIndex = openName === null ? -1 : images.findIndex((item) => item.name === openName);
  const openItem = openIndex >= 0 ? images[openIndex] : undefined;

  return (
    <>
      {images.length > 0 ? (
        <div>
          <p className={cn(SETTINGS_HEADING_CLASS, "mb-1")}>Images</p>
          <div className="-mx-0.5 flex gap-2 overflow-x-auto px-0.5 pb-0.5">
            {images.map((item) => (
              <NamedFileThumb
                key={item.name}
                href={hrefFor(item)}
                item={item}
                isActive={openName === item.name}
                onOpen={() => setOpenName(item.name)}
                extra={thumbExtra?.(item)}
              />
            ))}
          </div>
        </div>
      ) : null}
      {others.length > 0 ? (
        <div className={cn(images.length > 0 && "mt-2.5 border-t border-border pt-2.5")}>
          <p className={cn(SETTINGS_HEADING_CLASS, "mb-1.5")}>Other files</p>
          <ul className="flex flex-col">
            {others.map((item) => (
              <NamedFileRow
                key={item.name}
                href={hrefFor(item)}
                item={item}
                extra={rowExtra?.(item)}
              />
            ))}
          </ul>
        </div>
      ) : null}
      {openItem ? (
        <NamedFileLightbox
          href={hrefFor(openItem)}
          images={images}
          item={openItem}
          index={openIndex}
          onClose={() => setOpenName(null)}
          onShow={(index) => setOpenName(images[index].name)}
          extra={lightboxExtra?.(openItem)}
        />
      ) : null}
    </>
  );
}
