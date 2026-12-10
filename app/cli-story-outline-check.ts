import type { Command } from "commander";

type Run = (action: () => unknown) => Promise<void>;

/** `issue story outline-check unchanged <storyId> [--description-updated]`. */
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
        const { recordCommitSyncOutlineCheckUnchanged } = await import(
          "./server/services/story-commit-sync-check.js"
        );
        const check = await recordCommitSyncOutlineCheckUnchanged(
          storyId,
          descriptionUpdatedField(opts.descriptionUpdated),
        );
        console.log(JSON.stringify(check, null, 2));
      }),
    );
}
