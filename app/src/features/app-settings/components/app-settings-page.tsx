import { PageShell, READING_MEASURE_CLASS } from "@/components/page-shell";
import { useTabTitle } from "@/lib/tab-title/use-tab-title";
import { Button } from "@/components/ui/button";
import { ShellInlineFault, ShellLoadingState } from "@/app/shell-state";
import { cn } from "@/lib/utils/cn";
import { useBackupQuery } from "../api/queries";
import { BackupSettingsCard } from "./backup-settings-card";
import { ModelMappingSection } from "./model-mapping-section";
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
  const { data, isLoading, error, isFetching, refetch } = useBackupQuery();
  if (error) {
    return (
      <ShellInlineFault
        message={error.message}
        hint="Check the server, then reload."
        action={
          <Button
            variant="primary"
            disabled={isFetching}
            onClick={() => {
              void refetch();
            }}
          >
            Reload
          </Button>
        }
      />
    );
  }
  if (isLoading || !data) {
    return <ShellLoadingState label="Loading settings…" />;
  }
  return <BackupSettingsCard backup={data} />;
}

export function AppSettingsPage() {
  useTabTitle("Settings");
  return (
    <PageShell>
      <div className={cn("flex flex-col gap-4", READING_MEASURE_CLASS)}>
        <SettingsHeader />
        <BackupSettings />
        <TranscriptSettingsCard />
      </div>
      <ModelMappingSection />
    </PageShell>
  );
}
