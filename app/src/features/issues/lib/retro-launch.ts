import { skillPath } from "@/lib/plugin-paths";

/** First prompt naming the work root and retro skill to load. */
export function retroSessionMessage(
  workRootId: string,
  workRootTitle: string,
): string {
  return (
    `Run retro on ${workRootId} (${workRootTitle}) in the issue tracker ` +
    `using the issue-tracker-retro skill. ` +
    `Read ${skillPath("issue-tracker-retro")} and follow it.`
  );
}
