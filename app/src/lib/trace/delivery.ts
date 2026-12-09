import type {
  ClientTraceBatch,
  InteractionDetail,
  InteractionRecord,
} from "@server/schemas/trace";

const BATCH_DELAY_MS = 5_000;

type PendingBatch = Omit<ClientTraceBatch, "details"> & {
  details: (() => InteractionDetail)[];
};

let pending: PendingBatch = { records: [], details: [] };
let batchTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleBatch(): void {
  batchTimer ??= setTimeout(sendPendingTraces, BATCH_DELAY_MS);
}

/** Add a finished interaction to the pending batch. */
export function queueInteraction(record: InteractionRecord): void {
  pending.records.push(record);
  scheduleBatch();
}

/**
 * Add an interaction's full detail to the pending batch. `detail` runs when
 * the batch is sent, so it can include what the browser reports about the
 * interaction after it ends.
 */
export function queueInteractionDetail(detail: () => InteractionDetail): void {
  pending.details.push(detail);
  scheduleBatch();
}

/**
 * Send the pending batch now. `pageHiding` sends it so that it outlives a
 * page that is being hidden or closed.
 */
export function sendPendingTraces(pageHiding = false): Promise<void> {
  clearTimeout(batchTimer);
  batchTimer = undefined;
  if (pending.records.length === 0 && pending.details.length === 0) return Promise.resolve();
  const batch: ClientTraceBatch = {
    records: pending.records,
    details: pending.details.map((buildDetail) => buildDetail()),
  };
  pending = { records: [], details: [] };
  // Sent outside the shared request client: delivery is the tracer's own
  // traffic and must not join the interaction it reports. A batch the server
  // refuses or never receives is dropped, never sent again: traces must not
  // back up in the page.
  return fetch("/api/traces", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(batch),
    keepalive: pageHiding,
  }).then(
    () => undefined,
    () => undefined,
  );
}
