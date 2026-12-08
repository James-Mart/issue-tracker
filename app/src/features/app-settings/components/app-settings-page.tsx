import { PageShell, READING_MEASURE_CLASS } from "@/components/page-shell";
import { useTabTitle } from "@/lib/tab-title/use-tab-title";
import { cn } from "@/lib/utils/cn";
import { useAgentModelsQuery } from "@/features/agents/api/queries";
import { useSetDecomposerModel } from "../api/mutations";
import { useBackupQuery, useDecomposerModelsQuery } from "../api/queries";
import { BackupSettingsCard } from "./backup-settings-card";
import { DecomposerModelSettingsCard } from "./decomposer-model-settings";
import { ModelMappingSection } from "./model-mapping-section";
import { ModelPinsSection } from "./model-pins-section";
import { settingsQueryPlaceholder } from "./settings-query-placeholder";
import { TranscriptSettingsCard } from "./transcript-settings-card";

function SettingsHeader() {
  return (
    <header>
      <p className="font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-[hsl(var(--current))]">
        Settings
      </p>
      <h1 className="text-base font-semibold tracking-tight text-foreground">
        App settings
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Machine-wide configuration for this tracker instance. Additional
        sections can be added here as the product grows.
      </p>
    </header>
  );
}

function BackupSettings() {
  const query = useBackupQuery();
  const placeholder = settingsQueryPlaceholder(query, "Loading settings…");
  if (placeholder || !query.data) return placeholder;
  return <BackupSettingsCard backup={query.data} />;
}

function DecomposerSettings() {
  const stored = useDecomposerModelsQuery();
  const catalog = useAgentModelsQuery();
  const update = useSetDecomposerModel();
  const placeholder = settingsQueryPlaceholder(
    stored,
    "Loading decomposer models…",
  );
  if (placeholder || !stored.data) return placeholder;
  return (
    <DecomposerModelSettingsCard
      models={stored.data}
      entries={catalog.data?.models ?? []}
      pending={update.isPending || catalog.isLoading}
      onPick={(slot, modelId) => update.mutate({ slot, modelId })}
    />
  );
}

export function AppSettingsPage() {
  useTabTitle("Settings");
  return (
    <PageShell className="gap-6">
      <div className={cn("flex flex-col gap-4", READING_MEASURE_CLASS)}>
        <SettingsHeader />
        <BackupSettings />
        <DecomposerSettings />
        <TranscriptSettingsCard />
      </div>
      <ModelPinsSection />
      <ModelMappingSection />
    </PageShell>
  );
}
