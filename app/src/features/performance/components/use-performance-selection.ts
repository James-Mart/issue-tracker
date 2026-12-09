import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { TraceSource } from "@server/schemas/trace";
import type { PanelRevealRequest } from "./use-detail-panel-reveal";

/** Absent or unrecognized `?source=` query values intentionally land on the default client tab. */
function parseSourceParam(raw: string | null): TraceSource {
  switch (raw) {
    case "server":
    case "cli":
      return raw;
    default:
      return "client";
  }
}

/** An absent or empty query value means nothing is selected. */
function selectionParam(params: URLSearchParams, key: string): string | null {
  const value = params.get(key);
  return value === null || value === "" ? null : value;
}

export interface PerformanceSelection {
  source: TraceSource;
  /** The slowest name whose recent traces are listed. */
  name: string | null;
  /** The trace whose timeline is open. */
  traceId: string | null;
  /** The detail panel the latest selection opened. */
  revealRequest: PanelRevealRequest | null;
  selectSource: (source: TraceSource) => void;
  selectName: (name: string) => void;
  selectTrace: (traceId: string) => void;
  /** Select a name and open one of its traces together, as choosing a slow marker does. */
  selectMarkerTrace: (name: string, traceId: string) => void;
}

/**
 * What the Performance page shows, held in the URL so a view survives a
 * reload and can be linked: a source, a name within it, and a trace of that
 * name. Selecting at one level clears the levels beneath it.
 */
export function usePerformanceSelection(): PerformanceSelection {
  const [searchParams, setSearchParams] = useSearchParams();
  const [revealRequest, setRevealRequest] = useState<PanelRevealRequest | null>(null);

  const updateSearchParams = (update: (params: URLSearchParams) => void) => {
    setSearchParams(
      (prev) => {
        const updated = new URLSearchParams(prev);
        update(updated);
        return updated;
      },
      { replace: true },
    );
  };

  return {
    source: parseSourceParam(searchParams.get("source")),
    name: selectionParam(searchParams, "name"),
    traceId: selectionParam(searchParams, "trace"),
    revealRequest,
    selectSource: (source) => {
      updateSearchParams((params) => {
        if (source === "client") params.delete("source");
        else params.set("source", source);
        params.delete("name");
        params.delete("trace");
      });
    },
    selectName: (name) => {
      updateSearchParams((params) => {
        params.set("name", name);
        params.delete("trace");
      });
      setRevealRequest({ panel: "traces" });
    },
    selectTrace: (traceId) => {
      updateSearchParams((params) => params.set("trace", traceId));
      setRevealRequest({ panel: "timeline" });
    },
    selectMarkerTrace: (name, traceId) => {
      updateSearchParams((params) => {
        params.set("name", name);
        params.set("trace", traceId);
      });
      setRevealRequest({ panel: "timeline" });
    },
  };
}
