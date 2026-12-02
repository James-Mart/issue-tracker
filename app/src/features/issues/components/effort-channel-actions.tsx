import { useEffect, useMemo, useState } from "react";
import { FIELD_LABELS } from "@server/fields";
import type { EffortDetail } from "@server/services/efforts";
import { ShellState } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { useDecomposeOutline, useUpdateEffort } from "../api/mutations";
import { useIssuesQuery } from "../api/queries";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";
import { READY_TO_DECOMPOSE_LABEL } from "../lib/derived";
import {
  effortChannelDecompose,
  rootsOfEffort,
} from "../lib/effort-work";
import { outlineVersionLabel } from "../lib/effort-detail";
import { GateToggleButton } from "./gate-toggle-button";

const EMPTY_CLASS = "border-0 bg-transparent px-4 py-8 shadow-none";

const READY_DETAIL = "Launch a decomposer on the latest saved outline version.";

const OUT_OF_BAND_DETAIL =
  "Turning this off makes this effort ready to decompose.";

/** Decomposition channel when that channel has no session. */
export function EffortDecompositionEmptyState({
  label,
  effort,
  blocked = false,
}: {
  label: string;
  effort: EffortDetail;
  /** The other channel has a live run, so Decompose would be refused. */
  blocked?: boolean;
}) {
  const update = useUpdateEffort();
  const decompose = useDecomposeOutline(effort.id);
  const { saving, run } = useIssuePatchAction();
  const issues = useIssuesQuery("include");
  const [outOfBand, setOutOfBand] = useState(effort.outOfBand === true);

  useEffect(() => {
    setOutOfBand(effort.outOfBand === true);
  }, [effort.id, effort.outOfBand]);

  const listed = issues.data;
  const roots = useMemo(() => {
    if (!listed) return undefined;
    return rootsOfEffort(listed.issues, effort.id);
  }, [listed, effort.id]);
  const decomposeStart =
    listed === undefined || roots === undefined
      ? undefined
      : effortChannelDecompose(
          { concludedAt: effort.concludedAt, outOfBand },
          effort.outline?.version,
          roots,
          listed.issues,
          listed.derived,
        );
  const ready = decomposeStart?.ready === true;
  const from = decomposeStart?.from;

  const toggleOutOfBand = () => {
    if (saving) return;
    const next = !outOfBand;
    const previous = outOfBand;
    setOutOfBand(next);
    void run(async () => {
      try {
        await update.mutateAsync({
          id: effort.id,
          patch: { outOfBand: next },
        });
      } catch (err) {
        setOutOfBand(previous);
        throw err;
      }
    });
  };

  const start = () => {
    void run(async () => {
      await decompose.mutateAsync(from);
    });
  };

  if (outOfBand) {
    return (
      <div data-testid="effort-decomposition-empty" data-state="out-of-band">
        <ShellState
          className={EMPTY_CLASS}
          eyebrow={label}
          title="Implemented out of band"
          detail={OUT_OF_BAND_DETAIL}
          action={
            <GateToggleButton
              id={`effort-out-of-band-${effort.id}`}
              label={FIELD_LABELS.outOfBand}
              testId="effort-out-of-band"
              enabled={outOfBand}
              onToggle={toggleOutOfBand}
              disabled={saving}
            />
          }
        />
      </div>
    );
  }

  if (!issues.data && issues.isLoading) {
    return (
      <p
        role="status"
        className="px-4 py-8 text-center font-mono text-[11px] text-muted-foreground"
      >
        Loading…
      </p>
    );
  }

  if (!ready) {
    return (
      <div data-testid="effort-decomposition-empty" data-state="none">
        <ShellState
          className={EMPTY_CLASS}
          eyebrow={label}
          title={`No ${label.toLowerCase()} session.`}
          detail={`This channel is for ${label.toLowerCase()} work on this effort.`}
        />
      </div>
    );
  }

  return (
    <div data-testid="effort-decomposition-empty" data-state="ready">
      <ShellState
        className={EMPTY_CLASS}
        eyebrow={label}
        title={READY_TO_DECOMPOSE_LABEL}
        detail={
          from === undefined ? (
            READY_DETAIL
          ) : (
            <>
              Launch a decomposer from{" "}
              <span className="font-mono tabular-nums">
                {outlineVersionLabel(from)}
              </span>{" "}
              through the latest saved outline version.
            </>
          )
        }
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              data-testid="effort-decompose"
              disabled={saving || blocked}
              onClick={start}
            >
              Decompose
            </Button>
            <GateToggleButton
              id={`effort-out-of-band-${effort.id}`}
              label={FIELD_LABELS.outOfBand}
              testId="effort-out-of-band"
              enabled={outOfBand}
              onToggle={toggleOutOfBand}
              disabled={saving}
            />
          </div>
        }
      />
    </div>
  );
}
