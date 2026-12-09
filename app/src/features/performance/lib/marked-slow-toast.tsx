import { Timer } from "lucide-react";
import { toast } from "sonner";
import type { MarkableInteraction } from "@/lib/trace/interactions";

/** Confirm a placed slow marker by naming what it attached to; `null` when no interaction was recent. */
export function showMarkedSlowToast(interaction: MarkableInteraction | null): void {
  const icon = <Timer className="size-4" aria-hidden />;
  if (interaction) {
    toast(`Marked slow: ${interaction.name}`, { icon });
    return;
  }
  toast("Marked slow: no recent interaction", {
    icon,
    description: "The moment is recorded.",
  });
}
