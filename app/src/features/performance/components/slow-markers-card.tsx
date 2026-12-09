import type { TraceMarkerEntry } from "@server/services/trace-read";
import { useTraceMarkersQuery } from "../api/queries";
import { formatTraceStart } from "../lib/format";
import { markSlowHotkeyForPlatform } from "../lib/mark-slow-hotkey";
import { PanelQueryBody, PerformancePanel, selectableRowClass } from "./performance-panel";

function SlowMarkerRow({
  entry,
  selected,
  onSelect,
}: {
  entry: TraceMarkerEntry;
  selected: boolean;
  onSelect: (name: string, traceId: string) => void;
}) {
  const { marker, interaction } = entry;
  const content = (
    <>
      <span className="block font-mono text-xs tabular-nums text-muted-foreground">
        {formatTraceStart(marker.at)}
      </span>
      {interaction ? (
        <span className="mt-1 block break-words font-mono text-[13px] leading-snug text-foreground">
          {interaction.name}
        </span>
      ) : (
        <span className="mt-1 block font-mono text-[13px] leading-snug text-muted-foreground">
          {marker.traceId === undefined
            ? "No recent interaction"
            : "Interaction no longer available"}
        </span>
      )}
      {marker.note && (
        <span className="mt-1 block break-words text-xs leading-relaxed text-muted-foreground">
          {marker.note}
        </span>
      )}
    </>
  );

  return (
    <li>
      {interaction ? (
        <button
          type="button"
          aria-current={selected ? "true" : undefined}
          data-trace-name="slow-marker"
          onClick={() => onSelect(interaction.name, interaction.id)}
          className={selectableRowClass(selected)}
        >
          {content}
        </button>
      ) : (
        <div className="px-4 py-3">{content}</div>
      )}
    </li>
  );
}

/** Human-placed slow markers, newest first. Selecting one with an interaction opens its name and trace. */
export function SlowMarkersCard({
  selectedTraceId,
  onSelectMarker,
}: {
  selectedTraceId: string | null;
  onSelectMarker: (name: string, traceId: string) => void;
}) {
  const query = useTraceMarkersQuery();
  const hotkey = markSlowHotkeyForPlatform();

  return (
    <PerformancePanel
      headingId="slow-markers-heading"
      title="Slow markers"
      description="Human-marked moments that felt slow, linked to an interaction."
    >
      <PanelQueryBody
        query={query}
        loadingLabel="Loading slow markers…"
        faultHint="Check the server, then reload."
      >
        {({ markers }) =>
          markers.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              No slow markers recorded yet. Use Mark slow in the sidebar or press{" "}
              <kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground">
                {hotkey.shortcut}
              </kbd>{" "}
              when something feels slow.
            </p>
          ) : (
            <ol className="divide-y divide-border">
              {markers.map((entry) => (
                <SlowMarkerRow
                  key={entry.marker.id}
                  entry={entry}
                  selected={
                    entry.interaction !== null && entry.interaction.id === selectedTraceId
                  }
                  onSelect={onSelectMarker}
                />
              ))}
            </ol>
          )
        }
      </PanelQueryBody>
    </PerformancePanel>
  );
}
