import chokidar, { type FSWatcher } from "chokidar";
import { discriminatorPath } from "../config.js";
import { publishFrame } from "./conversation-stream.js";

export const DISCRIMINATOR_TOPIC = "discriminator";

let watcher: FSWatcher | null = null;

function emitChange(): void {
  publishFrame(DISCRIMINATOR_TOPIC, {
    event: { type: "change" },
    persist: false,
  });
}

const FILE_CHANGE_EVENTS = ["add", "change", "unlink"] as const;

/** Start the discriminator-file watcher once; publishes frames on the `discriminator` topic. */
export function startDiscriminatorEventsWatcher(): void {
  if (watcher) return;
  watcher = chokidar.watch(discriminatorPath, {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 20 },
  });
  for (const event of FILE_CHANGE_EVENTS) {
    watcher.on(event, emitChange);
  }
  watcher.on("error", (err) => console.error("discriminator watcher error:", err));
}