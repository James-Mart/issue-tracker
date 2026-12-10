import type { Command } from "commander";

type Run = (action: () => unknown) => Promise<void>;

const BODYLESS_ACTION_DESCRIPTIONS = {
  proposed:
    "this Story's pending draft holds the amended outline (to waiting at the outline gate)",
  yes:
    "publish this Story's pending draft as the next outline version and reconcile the Story's work root (waiting to reconciling)",
  "not-now": "discard this Story's pending draft (waiting to settled at the current version)",
  retry:
    "re-run the failed phase of this Story's commit-sync outline check (failed to checking or reconciling)",
  dismiss:
    "settle this failed commit-sync outline check as dismissed and discard any pending draft it owns (failed to settled)",
} as const;

/**
 * `issue story outline-check unchanged|proposed|yes|not-now|retry|dismiss <storyId>`.
 * Each takes the same write as its HTTP action and prints the updated record.
 */
export function registerStoryOutlineCheckCommands(kindCmd: Command, run: Run): void {
  const outlineCheck = kindCmd
    .command("outline-check")
    .description("commit-sync outline check actions on a Story");

  outlineCheck
    .command("unchanged")
    .argument("<storyId>", "story id")
    .option(
      "--description-updated",
      "the Story description was rewritten to match the commits",
    )
    .description(
      "the synced commits leave the outline as it states things (checking to settled)",
    )
    .action((storyId: string, opts: { descriptionUpdated?: boolean }) =>
      run(async () => {
        const { descriptionUpdatedField } = await import("./server/schemas/commit-sync-check.js");
        await recordAndPrint(storyId, "unchanged", descriptionUpdatedField(opts.descriptionUpdated));
      }),
    );

  for (const [action, description] of Object.entries(BODYLESS_ACTION_DESCRIPTIONS)) {
    outlineCheck
      .command(action)
      .argument("<storyId>", "story id")
      .description(description)
      .action((storyId: string) => run(() => recordAndPrint(storyId, action, {})));
  }
}

async function recordAndPrint(storyId: string, action: string, body: object): Promise<void> {
  const { recordCommitSyncOutlineCheckAction } = await import(
    "./server/services/story-commit-sync-check.js"
  );
  const check = await recordCommitSyncOutlineCheckAction(storyId, action, body);
  console.log(JSON.stringify(check, null, 2));
}
