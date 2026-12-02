import { useSearchParams } from "react-router-dom";
import { useTabTitle } from "@/lib/tab-title/use-tab-title";
import { PageShell } from "@/components/page-shell";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils/cn";
import { PipelineDiagram } from "../pipeline-diagram";
import {
  explicitPipelineId,
  parsePipelineId,
  parseStepId,
  pipelineById,
  writePipelineParam,
  writeStepParam,
} from "../pipeline-selection";
import { pipelines, type PipelineId } from "../shape";
import {
  PipelineStepSourcePanel,
  PipelineStepSourceSheet,
} from "./pipeline-step-source";

function PageEyebrow({ label }: { label: string }) {
  return (
    <header>
      <p className="font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-[hsl(var(--current))]">
        {label}
      </p>
    </header>
  );
}

function PipelineSwitcher({
  activeId,
  onSelect,
}: {
  activeId: PipelineId;
  onSelect: (id: PipelineId) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Pipeline"
      className="flex w-full max-w-md flex-wrap items-center gap-0.5 rounded-md border border-border p-0.5 shell:w-auto"
    >
      {pipelines.map((pipeline) => {
        const selected = activeId === pipeline.id;
        return (
          <button
            key={pipeline.id}
            type="button"
            role="tab"
            aria-selected={selected}
            id={`pipeline-tab-${pipeline.id}`}
            aria-controls="pipeline-diagram-panel"
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(pipeline.id)}
            className={cn(
              "flex-1 rounded-[calc(var(--radius)-2px)] px-3 py-1.5 text-xs font-medium transition-colors shell:flex-none",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {pipeline.title}
          </button>
        );
      })}
    </div>
  );
}

function PipelineDesignView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const pipelineQuery = searchParams.get("pipeline");
  const explicitId = explicitPipelineId(pipelineQuery);
  const activeId = parsePipelineId(pipelineQuery);
  const pipeline = pipelineById(activeId);
  useTabTitle(
    explicitId ? pipeline.title : "Pipelines",
    explicitId ? "Pipeline" : undefined,
  );
  const selectedStepId = parseStepId(searchParams.get("step"), pipeline);
  const selectedNode = pipeline.nodes.find((node) => node.id === selectedStepId);
  const selectedStep =
    selectedNode && selectedNode.kind !== "handoff" ? selectedNode : undefined;

  const selectPipeline = (id: PipelineId, replace: boolean) => {
    setSearchParams((prev) => {
      const next = writePipelineParam(prev, id);
      if (id !== activeId) next.delete("step");
      return next;
    }, { replace });
  };

  const selectStep = (stepId: string) => {
    setSearchParams(
      (prev) =>
        writeStepParam(prev, selectedStepId === stepId ? undefined : stepId),
      { replace: true },
    );
  };

  const dismissStep = () => {
    setSearchParams((prev) => writeStepParam(prev, undefined), {
      replace: true,
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 shell:flex-row shell:items-end shell:justify-between">
        <h1 className="font-display text-xl font-semibold text-foreground">
          {pipeline.title}
        </h1>
        <PipelineSwitcher
          activeId={activeId}
          onSelect={(id) => selectPipeline(id, true)}
        />
      </div>
      <div
        role="tabpanel"
        id="pipeline-diagram-panel"
        aria-labelledby={`pipeline-tab-${activeId}`}
        className="flex flex-col gap-4 shell:flex-row shell:items-start"
      >
        <PipelineDiagram
          className="min-w-0 flex-1"
          pipeline={pipeline}
          selectedStepId={selectedStepId}
          onSelectStep={selectStep}
          onHandoff={(target) => selectPipeline(target, false)}
        />
        {selectedStep && !isMobile ? (
          <PipelineStepSourcePanel
            stepId={selectedStep.id}
            title={selectedStep.name}
            source={selectedStep.source}
            onDismiss={dismissStep}
          />
        ) : null}
        {selectedStep && isMobile ? (
          <PipelineStepSourceSheet
            stepId={selectedStep.id}
            title={selectedStep.name}
            source={selectedStep.source}
            onDismiss={dismissStep}
          />
        ) : null}
      </div>
    </div>
  );
}

/** Top-level Pipelines destination. */
export function PipelinePage() {
  return (
    <PageShell>
      <PageEyebrow label="Pipelines" />
      <PipelineDesignView />
    </PageShell>
  );
}
