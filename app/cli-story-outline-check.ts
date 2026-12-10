import type { Command } from "commander";

type Run = (action: () => unknown) => Promise<void>;

/** `issue story outline-check unchanged <storyId>`. */
export function registerStoryOutlineCheckCommands(kindCmd: Command, run: Run): void {
  const outlineCheck = kindCmd
    .command("outline-check")
    .description("commit-sync outline check actions on a Story");

  outlineCheck
    .command("unchanged")
    .argument("<storyId>", "story id")
    .description("the synced commits leave the outline as it states things (checking to settled)")
    .action((storyId: string) =>
      run(async () => {
        const { recordCommitSyncOutlineCheckUnchanged } = await import(
          "./server/services/story-commit-sync-check.js"
        );
        const check = await recordCommitSyncOutlineCheckUnchanged(storyId);
        console.log(JSON.stringify(check, null, 2));
      }),
    );
}
