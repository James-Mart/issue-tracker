import { useEffect, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSaveMarkerNote } from "../api/marker-note";

interface MarkerNoteFieldProps {
  markerId: string;
  /** Told whether the toast holding the field must stay open: while it has focus or text and is unsaved. */
  onHeldOpenChange: (heldOpen: boolean) => void;
}

/** One-line note on a just-placed slow marker, saved with Enter or Save. */
export function MarkerNoteField({ markerId, onHeldOpenChange }: MarkerNoteFieldProps) {
  const [note, setNote] = useState("");
  const [focused, setFocused] = useState(false);
  const save = useSaveMarkerNote(markerId);
  const heldOpen = !save.isSuccess && (focused || note !== "");

  useEffect(() => {
    onHeldOpenChange(heldOpen);
  }, [heldOpen, onHeldOpenChange]);

  if (save.isSuccess) {
    return (
      <div className="mt-1.5 flex flex-col gap-1.5">
        <p role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
          <Check className="size-3" aria-hidden />
          Note saved
        </p>
        <p className="rounded-md border border-input bg-card px-3 py-1.5 text-sm text-foreground">
          {save.variables}
        </p>
      </div>
    );
  }

  const trimmed = note.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(trimmed);
  };

  return (
    <form
      onSubmit={submit}
      // Pressing in the field starts the toast's swipe-to-dismiss, so
      // selecting typed text would drag the toast away.
      onPointerDown={(event) => event.stopPropagation()}
      className="mt-1.5 flex items-center gap-2"
    >
      <Input
        aria-label="Note"
        placeholder="Add a note (optional)"
        value={note}
        readOnly={save.isPending}
        onChange={(event) => setNote(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="h-8 touch:h-11"
      />
      <Button type="submit" size="sm" disabled={trimmed === "" || save.isPending}>
        Save
      </Button>
    </form>
  );
}
