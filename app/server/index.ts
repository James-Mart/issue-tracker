// First import. Must not evaluate `@cursor/sdk`; the node gate below has not run.
import "./services/sdk-shell-host-binding-boot.js";
import { assertSupportedNodeRuntime } from "./node-runtime.js";

// Gate before any other server module loads — static imports would pull in
// `@cursor/sdk` (via agent-sessions) and can native-crash on Node < 22.13.
assertSupportedNodeRuntime();

const { assertGuestBoot } = await import("./services/guest-boot.js");
assertGuestBoot();

const { installAbortErrorGuard } = await import("./abort-error-guard.js");
installAbortErrorGuard();

const { ensureChildReaper } = await import("./services/child-reaper.js");
ensureChildReaper();

const { trackerGuest } = await import("./config.js");
if (!trackerGuest) {
  const { ensureGithubSshConnectionReuse } = await import("./services/ssh-connection-reuse.js");
  ensureGithubSshConnectionReuse();
}

// Before any boot step launches git, and while the process is still small:
// forking blocks the main thread in proportion to process memory.
const { installBrokerSpawners } = await import("./services/spawn-broker.js");
installBrokerSpawners();

const { startRequestSpanInstruments } = await import(
  "./services/request-spans.js"
);
startRequestSpanInstruments();

const { startTraceRetention } = await import("./services/trace-retention.js");
const stopTraceRetention = startTraceRetention();

const { captureRestartSupervision, RESTART_SUPERVISED_ENV_VAR } = await import(
  "./restart-contract.js"
);
captureRestartSupervision(Boolean(process.env[RESTART_SUPERVISED_ENV_VAR]));

const { captureMockupStackReapAtBoot } = await import("./mockup-stack-boot.js");
await captureMockupStackReapAtBoot();

const { attachMultiplexedWebSocket, createApp } = await import("./app.js");
const { attachMockupStackProxy } = await import("./routes/mockups.js");
const { refreshCatalogIfStale, validateRetiredBuiltIns } = await import(
  "./services/model-pins.js"
);
const { listenPort } = await import("./config.js");
const { agentSessions } = await import("./services/agent-sessions.js");
const { disposeSessionsAndReleasePrewarm, prewarmProjectWorkspaces } =
  await import("./services/workspace-prewarm.js");
const { installHttp2Diagnostics } = await import(
  "./services/http2-diagnostics.js"
);
const { validateRoleBodies } = await import("./services/role-bodies.js");

// Before anything can open an agent stream, so the patch lands first.
await installHttp2Diagnostics();

validateRetiredBuiltIns();
validateRoleBodies();

await refreshCatalogIfStale();

const { startStoreBackupSnapshotDriver } = await import(
  "./services/store-backup-snapshot.js"
);
startStoreBackupSnapshotDriver();

const app = createApp();

const { scrubOrphanedRunsAtBoot } = await import(
  "./services/orphan-run-scrub.js"
);
await scrubOrphanedRunsAtBoot();

const { closeOpenDelegationsAtBoot } = await import(
  "./services/open-delegation-boot.js"
);
await closeOpenDelegationsAtBoot();

const { startWorkQueueLauncher } = await import(
  "./services/work-queue-launcher.js"
);
startWorkQueueLauncher(agentSessions);

const { registerPrSyncStep, startPrSyncDriver } = await import(
  "./services/pr-sync-driver.js"
);
const { linkReviewPullRequests } = await import(
  "./services/review-pr-link.js"
);
const { trackReviewPullRequests } = await import(
  "./services/review-pr-tracking.js"
);
const { mirrorPrComments } = await import(
  "./services/pr-comment-mirror.js"
);
registerPrSyncStep(linkReviewPullRequests);
registerPrSyncStep(trackReviewPullRequests);
registerPrSyncStep(mirrorPrComments);
startPrSyncDriver();

const { dropUnownedAgentStackRecords } = await import(
  "./services/agent-stack.js"
);
const { sweepOrphanedReviewRuntimeBoots } = await import(
  "./services/review-runtime.js"
);
const { skipsGuestDuties } = await import("./services/store-read-only.js");
// Read-only shares the live conversations directory. Guest must not drop
// the parent stack's record either. Either flag skips the sweep.
if (!skipsGuestDuties()) {
  await sweepOrphanedReviewRuntimeBoots();
  await dropUnownedAgentStackRecords();
}

const { stopSpawnedMockupStacksOnShutdown } = await import(
  "./services/mockup-stack.js"
);
const { stopInFlightReviewRuntimesOnShutdown } = await import(
  "./services/review-runtime.js"
);
const { cancelInFlightAgentStackBootsOnShutdown } = await import(
  "./services/agent-stack.js"
);

const { migrateOpenReviewWorktrees } = await import(
  "./services/review-worktree.js"
);
await migrateOpenReviewWorktrees();

const server = app.listen(listenPort, () => {
  console.log(
    `issue-tracker server listening on http://localhost:${listenPort}`,
  );
});
attachMultiplexedWebSocket(server);
attachMockupStackProxy(server);

const { startCliHandoverWorker } = await import("./services/cli-handover-host.js");
startCliHandoverWorker();

// Optional warm-up: the first `send()` against a cold workspace does the work
// itself, so this must not delay `listen()`.
const prewarmReleases = prewarmProjectWorkspaces().catch((err: unknown) => {
  console.error("workspace prewarm failed", err);
  return [];
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(
    `received ${signal}; cancelling in-flight boots and disposing agent sessions…`,
  );
  let failed: unknown;
  const bootStops = await Promise.allSettled([
    stopInFlightReviewRuntimesOnShutdown(),
    cancelInFlightAgentStackBootsOnShutdown(),
  ]);
  for (const result of bootStops) {
    if (result.status !== "rejected") continue;
    failed ??= result.reason;
    console.error("shutdown failed", result.reason);
  }
  try {
    await disposeSessionsAndReleasePrewarm(
      () => agentSessions.disposeAll(),
      prewarmReleases,
    );
    await stopSpawnedMockupStacksOnShutdown();
  } catch (err) {
    failed ??= err;
    console.error("shutdown failed", err);
  }
  stopTraceRetention();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  process.exit(failed === undefined ? 0 : 1);
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
