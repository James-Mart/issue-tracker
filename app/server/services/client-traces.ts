import type { ClientTraceBatch } from "../schemas/trace.js";
import { storedInteraction } from "./admitted-interaction-names.js";
import { appGitSha } from "./app-git-sha.js";
import { appendTraceDetail, appendTraceSummary } from "./trace-store.js";

/**
 * Write a browser's batch of interactions into the client segments. Each
 * summary's `id` is the interaction's trace id, and its `sha` is this app's:
 * the server and the client it serves come from one checkout.
 */
export function recordClientTraces(batch: ClientTraceBatch): void {
  const sha = appGitSha();
  for (const { traceId, ...interaction } of batch.records) {
    const stored = storedInteraction(interaction.name, interaction.attrs);
    appendTraceSummary({ id: traceId, source: "client", sha, ...interaction, ...stored });
  }
  for (const { traceId, startedAt, spans } of batch.details) {
    appendTraceDetail("client", startedAt, { id: traceId, spans });
  }
}
