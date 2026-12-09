import { Timer } from "lucide-react";
import { toast } from "sonner";
import type { MarkableInteraction } from "@/lib/trace/interactions";
import { MarkerNoteField } from "../components/marker-note-field";

/**
 * Confirm a placed slow marker by naming what it attached to, and offer a
 * note on it; `interaction` is null when none was recent. The toast
 * dismisses on its own unless its note field holds it open.
 */
export function showMarkedSlowToast(
  markerId: string,
  interaction: MarkableInteraction | null,
): void {
  const title = interaction
    ? `Marked slow: ${interaction.name}`
    : "Marked slow: no recent interaction";
  const holdOpen = (heldOpen: boolean) => {
    toast(title, { id: markerId, duration: heldOpen ? Infinity : undefined });
  };
  toast(title, {
    id: markerId,
    icon: <Timer className="size-4" aria-hidden />,
    classNames: { icon: "mt-0.5 self-start", content: "min-w-0 flex-1" },
    description: (
      <>
        {!interaction && <p>The moment is recorded.</p>}
        <MarkerNoteField markerId={markerId} onHeldOpenChange={holdOpen} />
      </>
    ),
  });
}
