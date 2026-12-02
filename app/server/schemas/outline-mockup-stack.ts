/** `GET` / `POST` / `DELETE /api/issues/:id/mockups`. */
export type OutlineMockupStackPhase = "live" | "stopped" | "failed";

/**
 * The outline's Storybook, as Launch Storybook reads it.
 * `authorRun` is the mockup author's last reported run, which decides whether
 * Start restores bundles or serves the tree the author left.
 * `directions` are the accepted live bundles. `storybookPath` is the public
 * prefix the tracker serves the Storybook at.
 */
export type OutlineMockupStackStatus = {
  phase: OutlineMockupStackPhase;
  command?: string;
  outputTail?: string;
  canRestore: boolean;
  treeMatchesPack: boolean;
  storybookPath: string;
  authorRun: "running" | "failed" | "clean";
  directions: string[];
};
