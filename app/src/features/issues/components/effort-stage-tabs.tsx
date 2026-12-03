import {
  ChevronDown,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CirclePause,
  CircleX,
  Circle,
  LoaderCircle,
  type LucideIcon,
} from "lucide-react";
import { tabTriggerClassName } from "@/components/ui/tab-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils/cn";
import type { LifecycleStage, StageId, StageState } from "../lib/effort-lifecycle";
import { otherStageNeedingYou, STAGE_LABELS } from "../lib/effort-stage";

const STATE_ICONS: Record<StageState, LucideIcon> = {
  empty: CircleDashed,
  running: LoaderCircle,
  waiting: Circle,
  paused: CirclePause,
  done: CircleCheck,
  failed: CircleX,
  skipped: CircleMinus,
};

const STATE_TONES: Partial<Record<StageState, string>> = {
  running: "[color:hsl(var(--current))]",
  waiting: "[color:hsl(var(--warning))]",
  failed: "[color:hsl(var(--blocked))]",
};

/** A stage's state as an icon and its word. */
export function StageStateLabel({ state, className }: { state: StageState; className?: string }) {
  const Icon = STATE_ICONS[state];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 font-sans text-xs normal-case tracking-normal",
        STATE_TONES[state] ?? "text-muted-foreground",
        className,
      )}
      data-testid="stage-state"
      data-state={state}
    >
      <Icon
        aria-hidden
        className={cn("h-3 w-3", state === "running" && "motion-safe:animate-spin")}
      />
      {state}
    </span>
  );
}

function DesktopTabs({
  stages,
  selected,
  onSelect,
}: {
  stages: readonly LifecycleStage[];
  selected: StageId;
  onSelect: (stage: StageId) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Stages"
      className="hidden border-b border-border shell:flex"
      data-testid="effort-stage-tabs"
    >
      {stages.map(({ stage, state }) => (
        <button
          key={stage}
          type="button"
          role="tab"
          id={`effort-stage-tab-${stage}`}
          aria-selected={stage === selected}
          aria-controls="effort-stage-panel"
          className={cn(tabTriggerClassName(stage === selected), "flex-col items-start gap-0.5")}
          data-testid={`effort-stage-tab-${stage}`}
          onClick={() => onSelect(stage)}
        >
          {STAGE_LABELS[stage]}
          <StageStateLabel state={state} />
        </button>
      ))}
    </div>
  );
}

/** Phone: one bar naming the selected stage; its menu lists every stage. */
function PhoneStageBar({
  stages,
  selected,
  onSelect,
}: {
  stages: readonly LifecycleStage[];
  selected: StageId;
  onSelect: (stage: StageId) => void;
}) {
  const index = stages.findIndex((stage) => stage.stage === selected);
  const current = stages[index];
  const other = otherStageNeedingYou(stages, selected);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex w-full items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shell:hidden"
        aria-label={`Stage: ${STAGE_LABELS[selected]}, ${current.state}. Choose a stage`}
        data-testid="effort-stage-bar"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-display text-[11px] font-semibold uppercase tracking-[0.14em] text-foreground">
            {STAGE_LABELS[selected]}
            <span className="font-mono font-normal normal-case tracking-normal text-muted-foreground">
              {" "}
              · {index + 1} of {stages.length}
            </span>
          </span>
          <StageStateLabel state={current.state} />
          {other ? (
            <span
              className={cn("font-mono text-[11px]", STATE_TONES[other.state])}
              data-testid="effort-stage-bar-other"
            >
              {STAGE_LABELS[other.stage]} · {other.state}
            </span>
          ) : null}
        </span>
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[var(--radix-dropdown-menu-trigger-width)]"
        data-testid="effort-stage-menu"
      >
        {stages.map(({ stage, state }) => (
          <DropdownMenuItem
            key={stage}
            className="flex-col items-start gap-0.5 py-2"
            data-testid={`effort-stage-menu-${stage}`}
            onSelect={() => onSelect(stage)}
          >
            <span className="text-sm text-foreground">{STAGE_LABELS[stage]}</span>
            <StageStateLabel state={state} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The three stage tabs under the title; a phone shows them as one bar. */
export function EffortStageTabs(props: {
  stages: readonly LifecycleStage[];
  selected: StageId;
  onSelect: (stage: StageId) => void;
}) {
  return (
    <>
      <DesktopTabs {...props} />
      <PhoneStageBar {...props} />
    </>
  );
}
