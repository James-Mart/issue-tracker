import { useMemo, type ReactNode } from "react";
import type { TraceShow } from "@server/services/trace-read";
import { cn } from "@/lib/utils/cn";
import {
  formatCount,
  formatDurationMs,
  formatOffsetMs,
  formatStillPending,
} from "../lib/format";
import { processMetrics, requestStatusLabel, tracePath } from "../lib/trace-attrs";
import {
  buildTraceTimeline,
  type AxisTick,
  type ClientLane,
  type InteractionEnding,
  type ProcessLane,
} from "../lib/trace-timeline";

const CLIENT_LANE_HEIGHT = 24;
const PROCESS_LANE_HEIGHT = 14;
const BAR_HEIGHT = 10;
const LEGEND_GLYPH_SIZE = 12;
/** A lane's label gutter plus the margins around its track, as `LaneRow` lays them out. */
const LANE_CHROME_REM = 6.75;

type Coordinate = number | string;

function percent(fraction: number): string {
  return `${(fraction * 100).toFixed(3)}%`;
}

const ENDING_STROKE: Record<InteractionEnding, string> = {
  settled: "hsl(var(--merged))",
  unsettled: "hsl(var(--warn))",
  superseded: "hsl(var(--mut))",
};

function endingLabel(ending: InteractionEnding, atMs: number): string {
  const at = formatDurationMs(atMs);
  switch (ending) {
    case "settled":
      return `settled ${at}`;
    case "unsettled":
      return formatStillPending(atMs);
    case "superseded":
      return `superseded at ${at}`;
  }
}

function InputMark({ cx, cy }: { cx: Coordinate; cy: Coordinate }) {
  return (
    <circle
      cx={cx}
      cy={cy}
      r={4}
      fill="hsl(var(--card))"
      stroke="hsl(var(--ink))"
      strokeWidth={1.5}
    />
  );
}

function NextPaintMark({ cx, cy }: { cx: Coordinate; cy: Coordinate }) {
  return <circle cx={cx} cy={cy} r={2.5} fill="hsl(var(--ink))" />;
}

function EndMark({
  ending,
  cx,
  cy,
}: {
  ending: InteractionEnding;
  cx: Coordinate;
  cy: Coordinate;
}) {
  const stroke = ENDING_STROKE[ending];
  return (
    <circle
      cx={cx}
      cy={cy}
      r={4}
      fill={ending === "settled" ? stroke : "hsl(var(--card))"}
      stroke={stroke}
      strokeWidth={1.5}
    />
  );
}

function LongFrameMark({
  x,
  width,
  cy,
}: {
  x: Coordinate;
  width: Coordinate;
  cy: number;
}) {
  return (
    <rect
      x={x}
      y={cy - BAR_HEIGHT / 2}
      width={width}
      height={BAR_HEIGHT}
      fill="hsl(var(--ink) / 0.3)"
    />
  );
}

function TickLines({ ticks }: { ticks: readonly AxisTick[] }) {
  return (
    <>
      {ticks.map((tick) => (
        <line
          key={tick.atMs}
          x1={percent(tick.position)}
          x2={percent(tick.position)}
          y1={0}
          y2="100%"
          stroke="hsl(var(--rail))"
          strokeWidth={1}
        />
      ))}
    </>
  );
}

/** One row on the shared axis: its label stays in view while a long trace scrolls under it. */
function LaneRow({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="flex items-center">
      <div className="sticky left-0 z-10 flex w-[4.5rem] shrink-0 items-center self-stretch bg-card pl-4 font-mono text-[11px] text-muted-foreground">
        {label}
      </div>
      <div className="relative ml-3 mr-6 min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Text beneath a lane, held to the panel's width so it reads without scrolling. */
function LaneCaption({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "sticky left-0 w-[100cqw] pb-3 pl-[5.25rem] pr-4 pt-1 font-mono text-[11px] leading-relaxed text-muted-foreground",
        className,
      )}
    >
      {children}
    </div>
  );
}

function LegendItem({ glyph, children }: { glyph: ReactNode; children: ReactNode }) {
  return (
    <li className="inline-flex items-center gap-1.5">
      <svg
        width={LEGEND_GLYPH_SIZE}
        height={LEGEND_GLYPH_SIZE}
        className="shrink-0 overflow-visible"
        aria-hidden
      >
        {glyph}
      </svg>
      {children}
    </li>
  );
}

function AxisRow({ ticks }: { ticks: readonly AxisTick[] }) {
  return (
    <LaneRow>
      <div className="relative h-5">
        {ticks.map((tick) => (
          <span
            key={tick.atMs}
            className="absolute top-0 -translate-x-1/2 whitespace-nowrap font-mono text-[10px] tabular-nums text-muted-foreground"
            style={{ left: percent(tick.position) }}
          >
            {tick.label}
          </span>
        ))}
      </div>
    </LaneRow>
  );
}

function ClientLaneRows({ lane, ticks }: { lane: ClientLane; ticks: readonly AxisTick[] }) {
  const mid = CLIENT_LANE_HEIGHT / 2;
  const glyphMid = LEGEND_GLYPH_SIZE / 2;
  const longFrameMs = lane.longFrames.reduce((total, frame) => total + frame.durationMs, 0);
  return (
    <>
      <LaneRow label="client">
        <svg
          width="100%"
          height={CLIENT_LANE_HEIGHT}
          className="block overflow-visible"
          aria-hidden
        >
          <TickLines ticks={ticks} />
          <line
            x1={percent(lane.input.position)}
            x2={percent(lane.end.position)}
            y1={mid}
            y2={mid}
            stroke={lane.ending === "unsettled" ? ENDING_STROKE.unsettled : "hsl(var(--mut))"}
            strokeWidth={1.5}
            strokeDasharray={lane.ending === "unsettled" ? "4 3" : undefined}
          />
          {lane.longFrames.map((frame) => (
            <LongFrameMark
              key={frame.startMs}
              x={percent(frame.start)}
              width={percent(frame.width)}
              cy={mid}
            />
          ))}
          <InputMark cx={percent(lane.input.position)} cy={mid} />
          {lane.nextPaint && <NextPaintMark cx={percent(lane.nextPaint.position)} cy={mid} />}
          <EndMark ending={lane.ending} cx={percent(lane.end.position)} cy={mid} />
        </svg>
      </LaneRow>
      <LaneCaption>
        <ul className="flex flex-wrap gap-x-4 gap-y-0.5">
          <LegendItem glyph={<InputMark cx={glyphMid} cy={glyphMid} />}>input</LegendItem>
          {lane.nextPaint ? (
            <LegendItem glyph={<NextPaintMark cx={glyphMid} cy={glyphMid} />}>
              next paint {formatDurationMs(lane.nextPaint.atMs)}
            </LegendItem>
          ) : (
            <li>no paint before it ended</li>
          )}
          <LegendItem glyph={<EndMark ending={lane.ending} cx={glyphMid} cy={glyphMid} />}>
            {endingLabel(lane.ending, lane.end.atMs)}
          </LegendItem>
          {lane.longFrames.length > 0 && (
            <LegendItem
              glyph={<LongFrameMark x={1} width={LEGEND_GLYPH_SIZE - 2} cy={glyphMid} />}
            >
              long animation frames {formatCount(lane.longFrames.length)} ·{" "}
              {formatDurationMs(longFrameMs)}
            </LegendItem>
          )}
        </ul>
        {lane.pendingRequests.length > 0 && (
          <p className="mt-1 break-words text-[hsl(var(--warn))]">
            Still waiting for {lane.pendingRequests.join(", ")}
          </p>
        )}
      </LaneCaption>
    </>
  );
}

function ProcessLaneRows({
  lane,
  label,
  ticks,
  withinInteraction,
}: {
  lane: ProcessLane;
  label?: string;
  ticks: readonly AxisTick[];
  /** The lane is one of an interaction's server requests, so it is named and placed against the input. */
  withinInteraction: boolean;
}) {
  const { trace, interval } = lane;
  const failed = trace.state === "error";
  const fill = failed ? "hsl(var(--blocked))" : "hsl(var(--ink) / 0.7)";
  const barTop = (PROCESS_LANE_HEIGHT - BAR_HEIGHT) / 2;
  const metrics = [
    ...(withinInteraction ? [{ label: "at", value: formatOffsetMs(interval.startMs) }] : []),
    ...processMetrics(trace),
  ];
  return (
    <>
      <LaneRow label={label}>
        <svg
          width="100%"
          height={PROCESS_LANE_HEIGHT}
          className="block overflow-visible"
          aria-hidden
        >
          <TickLines ticks={ticks} />
          <rect
            x={percent(interval.start)}
            y={barTop}
            width={percent(interval.width)}
            height={BAR_HEIGHT}
            rx={2}
            fill={fill}
          />
          {/* Keeps a request too short for its share of the axis visible. */}
          <line
            x1={percent(interval.start)}
            x2={percent(interval.start)}
            y1={barTop}
            y2={barTop + BAR_HEIGHT}
            stroke={fill}
            strokeWidth={2}
          />
        </svg>
      </LaneRow>
      <LaneCaption>
        {withinInteraction && (
          <p className="break-words text-xs text-foreground" title={tracePath(trace) ?? undefined}>
            {trace.name}
            <span className="text-muted-foreground"> · {formatDurationMs(trace.durationMs)}</span>
            {failed && (
              <span className="text-[hsl(var(--blocked))]"> · {requestStatusLabel(trace)}</span>
            )}
          </p>
        )}
        <p>{metrics.map((metric) => `${metric.label} ${metric.value}`).join(" · ")}</p>
      </LaneCaption>
    </>
  );
}

/**
 * One trace drawn on a shared time axis: a client interaction's lane over one
 * bar per server request it caused, or the single bar of a server request or
 * a CLI invocation, each with its metrics beneath it. A trace too long for
 * the panel scrolls sideways.
 */
export function TraceTimeline({ shown }: { shown: TraceShow }) {
  const timeline = useMemo(() => buildTraceTimeline(shown), [shown]);
  const { client, processes, ticks } = timeline;
  const processLabel = shown.trace.summary.source === "cli" ? "cli" : "server";

  return (
    <div
      role="group"
      aria-label="Timeline"
      tabIndex={0}
      className="overflow-x-auto py-3 [container-type:inline-size] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <div style={{ minWidth: `calc(${timeline.minTrackWidthPx}px + ${LANE_CHROME_REM}rem)` }}>
        <AxisRow ticks={ticks} />
        {client && <ClientLaneRows lane={client} ticks={ticks} />}
        {processes.map((lane, index) => (
          <ProcessLaneRows
            key={lane.trace.id}
            lane={lane}
            label={index === 0 ? processLabel : undefined}
            ticks={ticks}
            withinInteraction={client !== null}
          />
        ))}
        {client && processes.length === 0 && (
          <LaneRow label="server">
            <p className="py-1 font-mono text-[11px] text-muted-foreground">
              No server request carried this interaction's trace id.
            </p>
          </LaneRow>
        )}
      </div>
    </div>
  );
}
