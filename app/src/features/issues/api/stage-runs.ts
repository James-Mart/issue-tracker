import { request } from "@/lib/api/client";
import type { StageRunRow, StageRunStage } from "../lib/stage-runs";

export type StageRunsResponse = {
  runs: StageRunRow[];
};

/** Rows for one Effort stage. Fetched when the Runs section opens. */
export function fetchStageRuns(
  effortId: string,
  stage: StageRunStage,
): Promise<StageRunsResponse> {
  return request<StageRunsResponse>(
    `/api/issues/${encodeURIComponent(effortId)}/stage-runs?stage=${stage}`,
  );
}
