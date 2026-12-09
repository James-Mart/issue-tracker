import { useMemo } from "react";
import type { TraceTrendPoint } from "@server/services/trace-read";
import { cn } from "@/lib/utils/cn";
import {
  DAY_MS,
  formatDurationMs,
  STATS_WINDOW_DAYS,
  utcDayStartMs,
  type SlowestNamesSort,
} from "../lib/format";

export const SPARKLINE_WIDTH = 84;
export const SPARKLINE_HEIGHT = 20;
const PAD_X = 2;
const PAD_Y = 3;

export interface PlottedTrendPoint {
  day: string;
  value: number;
  x: number;
  y: number;
}

export interface TrendSparklineGeometry {
  points: PlottedTrendPoint[];
  polylinePoints: string;
  baselineY: number;
  label: string;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function describeTrend(
  name: string,
  metric: SlowestNamesSort,
  points: readonly PlottedTrendPoint[],
  bounds: { min: number; max: number } | null,
): string {
  if (points.length === 0 || !bounds) {
    return `No ${metric} trend data for ${name} in the last ${STATS_WINDOW_DAYS} days`;
  }
  const first = points[0]!;
  if (points.length === 1) {
    return `${STATS_WINDOW_DAYS}-day ${metric} trend for ${name}: ${formatDurationMs(first.value)} on ${first.day} (1 day)`;
  }
  const last = points[points.length - 1]!;
  return `${STATS_WINDOW_DAYS}-day ${metric} trend for ${name} across ${points.length} days (${first.day} to ${last.day}): min ${formatDurationMs(bounds.min)}, max ${formatDurationMs(bounds.max)}, latest ${formatDurationMs(last.value)}`;
}

/**
 * Project server-ordered (`YYYY-MM-DD` ascending) per-day latency points onto
 * the horizontal axis from `windowStartDay` through `max(windowEndDay, lastDay)`
 * (extending past `windowEndDay` only if server UTC rolled over midnight before
 * the client) with a zero-anchored vertical scale.
 */
export function buildTrendSparkline({
  name,
  trend,
  metric,
  windowStartDay,
  windowEndDay,
}: {
  name: string;
  trend: readonly TraceTrendPoint[];
  metric: SlowestNamesSort;
  windowStartDay: string;
  windowEndDay: string;
}): TrendSparklineGeometry {
  const plotW = SPARKLINE_WIDTH - PAD_X * 2;
  const plotH = SPARKLINE_HEIGHT - PAD_Y * 2;
  const baselineY = round1(PAD_Y + plotH);

  const inWindow = trend.filter((point) => point.day >= windowStartDay);
  if (inWindow.length === 0) {
    return {
      points: [],
      polylinePoints: "",
      baselineY,
      label: describeTrend(name, metric, [], null),
    };
  }

  const startMs = utcDayStartMs(windowStartDay);
  const windowEndMs = utcDayStartMs(windowEndDay);
  const lastDayMs = utcDayStartMs(inWindow[inWindow.length - 1]!.day);
  const effectiveEndMs = Math.max(windowEndMs, lastDayMs);
  const spanDays = Math.max(1, Math.round((effectiveEndMs - startMs) / DAY_MS));

  let min = Infinity;
  let max = -Infinity;
  for (const point of inWindow) {
    const value = point[metric];
    if (value < min) min = value;
    if (value > max) max = value;
  }

  const points: PlottedTrendPoint[] = inWindow.map((point) => {
    const value = point[metric];
    const dayOffset = Math.round((utcDayStartMs(point.day) - startMs) / DAY_MS);
    const x = round1(PAD_X + (dayOffset / spanDays) * plotW);
    let y: number;
    if (max === 0) {
      y = baselineY;
    } else if (min === max) {
      y = round1(PAD_Y + plotH / 2);
    } else {
      y = round1(PAD_Y + (1 - value / max) * plotH);
    }
    return { day: point.day, value, x, y };
  });

  const polylinePoints = points.map((pt) => `${pt.x},${pt.y}`).join(" ");
  return {
    points,
    polylinePoints,
    baselineY,
    label: describeTrend(name, metric, points, { min, max }),
  };
}

export function TrendSparkline({
  name,
  trend,
  metric,
  windowStartDay,
  windowEndDay,
  className,
}: {
  name: string;
  trend: readonly TraceTrendPoint[];
  metric: SlowestNamesSort;
  windowStartDay: string;
  windowEndDay: string;
  className?: string;
}) {
  const { points, polylinePoints, baselineY, label } = useMemo(
    () =>
      buildTrendSparkline({
        name,
        trend,
        metric,
        windowStartDay,
        windowEndDay,
      }),
    [name, trend, metric, windowStartDay, windowEndDay],
  );

  return (
    <svg
      width={SPARKLINE_WIDTH}
      height={SPARKLINE_HEIGHT}
      viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
      role="img"
      aria-label={label}
      className={cn("block shrink-0", className)}
    >
      <title>{label}</title>
      <line
        x1={PAD_X}
        y1={baselineY}
        x2={SPARKLINE_WIDTH - PAD_X}
        y2={baselineY}
        stroke="hsl(var(--rail))"
        strokeWidth={1}
      />
      {points.length === 1 ? (
        <circle
          cx={points[0]!.x}
          cy={points[0]!.y}
          r={2}
          fill="hsl(var(--ink) / 0.85)"
        />
      ) : points.length >= 2 ? (
        <polyline
          points={polylinePoints}
          fill="none"
          stroke="hsl(var(--ink) / 0.8)"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  );
}
