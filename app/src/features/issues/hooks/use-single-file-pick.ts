import { useRef } from "react";
import type { UploadAttachmentMutation } from "./use-issue-detail-file-upload";

/** Picks one file through a hidden input, uploads it, and clears the input. */
export function useSingleFilePick(upload: UploadAttachmentMutation) {
  const inputRef = useRef<HTMLInputElement>(null);

  const onPick = () => {
    inputRef.current?.click();
  };

  const onFileChange = (list: FileList | null) => {
    const file = list?.[0];
    if (!file || upload.isPending) return;
    upload.mutate(file, {
      onSettled: () => {
        if (inputRef.current) inputRef.current.value = "";
      },
    });
  };

  return { inputRef, onPick, onFileChange };
}
