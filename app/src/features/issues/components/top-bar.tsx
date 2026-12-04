import { useMemo } from "react";
import { Link } from "react-router-dom";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { currentGlow, liveChip } from "@/components/ui/overlay-surfaces";
import { cn } from "@/lib/utils/cn";
import { useCockpitEffortsQuery, useIssuesQuery } from "../api/queries";
import { overlayCockpitLaunchAck } from "../lib/cockpit-launch-sync";
import { hasInFlightWork } from "../lib/derived";
import { issuePath } from "../lib/links";
import { firstEffortWaitingOnYou } from "../lib/run-waiting-on-you";
import {
  useCockpitLaunchIssuesSync,
  useCockpitLaunchStore,
} from "../store/use-cockpit-launch-store";
import { BackupChip } from "./backup-chip";
import { RestartControl } from "./restart-control";

export function TopBar() {
  const { data } = useIssuesQuery();
  const { data: cockpitEfforts } = useCockpitEffortsQuery();
  const pending = useCockpitLaunchStore((s) => s.pending);
  const ack = useCockpitLaunchStore((s) => s.ack);
  useCockpitLaunchIssuesSync(data?.derived);

  const waitingOn = useMemo(
    () =>
      firstEffortWaitingOnYou(
        data?.issues ?? [],
        data?.derived ?? {},
        cockpitEfforts?.efforts ?? [],
      ),
    [cockpitEfforts?.efforts, data?.derived, data?.issues],
  );

  const live = useMemo(() => {
    const issues = data?.issues ?? [];
    const derived = data?.derived ?? {};
    const derivedForLive = ack
      ? overlayCockpitLaunchAck(derived, issues, ack)
      : derived;
    return Boolean(pending) || hasInFlightWork(issues, derivedForLive);
  }, [ack, data?.derived, data?.issues, pending]);

  const dot = (
    <span
      aria-hidden
      className={cn(
        "h-[7px] w-[7px] shrink-0 rounded-full",
        waitingOn
          ? "bg-[hsl(var(--warn))]"
          : live
            ? cn("bg-[hsl(var(--current))] motion-safe:animate-live-dot", currentGlow)
            : "bg-[hsl(var(--rail-lit))]",
      )}
    />
  );

  return (
    <header className="sticky top-0 z-20 flex min-h-12 shrink-0 flex-nowrap items-center justify-between gap-x-4 gap-y-1 border-b border-border bg-background px-3 shell:flex-wrap shell:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <SidebarTrigger />
        {waitingOn ? (
          <Link
            to={issuePath(waitingOn.projectId, waitingOn.effortId)}
            className={cn(
              liveChip,
              "min-w-0 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            )}
            data-live={live ? "true" : "false"}
            data-waiting-on-you="true"
            aria-live="polite"
            title={`Open ${waitingOn.title}`}
          >
            {dot}
            <span className="truncate">waiting on you</span>
          </Link>
        ) : (
          <span
            className={cn(liveChip, "min-w-0")}
            data-live={live ? "true" : "false"}
            aria-live="polite"
          >
            {dot}
            <span className="truncate">{live ? "running" : "all quiet"}</span>
          </span>
        )}
        <BackupChip />
      </div>
      <div className="flex min-w-0 items-center justify-end gap-2 shell:items-start">
        <RestartControl />
      </div>
    </header>
  );
}
