import { Bot } from "lucide-react";
import { StoredModelIdLabel } from "@/components/stored-model-id-label";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils/cn";

export function ModelBadge({
  model,
  className,
}: {
  model: string;
  className?: string;
}) {
  return (
    <Badge
      variant="secondary"
      className={cn("gap-1 font-mono tabular-nums", className)}
      data-testid="model-badge"
    >
      <Bot className="h-3 w-3" />
      <StoredModelIdLabel id={model} />
    </Badge>
  );
}
