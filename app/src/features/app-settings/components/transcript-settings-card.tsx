import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SettingsCard } from "@/features/issues/components/detail-section";
import { useTranscriptPreferencesStore } from "@/features/agents/store/use-transcript-preferences-store";

export function TranscriptSettingsCard() {
  const showToolUseId = useId();
  const showToolUse = useTranscriptPreferencesStore((s) => s.showToolUse);
  const setShowToolUse = useTranscriptPreferencesStore((s) => s.setShowToolUse);

  return (
    <SettingsCard
      title="Transcripts"
      data-testid="transcript-settings-card"
      action={
        <div className="flex h-7 items-center gap-2">
          <Switch
            id={showToolUseId}
            checked={showToolUse}
            onCheckedChange={setShowToolUse}
          />
          <Label htmlFor={showToolUseId} className="cursor-pointer font-normal">
            Show tool use
          </Label>
        </div>
      }
    >
      <p className="text-sm text-muted-foreground">
        When off, agent transcripts hide ordinary tool calls so thinking reads
        as one continuous block. Delegations still show as sub-agent cards.
        Saved in this browser.
      </p>
    </SettingsCard>
  );
}
