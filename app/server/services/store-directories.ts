import { existsSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { issuesDir } from "../config.js";

/** Child directory names in the issues store, including symlinks to directories. */
export function storeDirectoryNames(): string[] {
  if (!existsSync(issuesDir)) return [];
  return readdirSync(issuesDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() ||
        (entry.isSymbolicLink() && statSync(join(issuesDir, entry.name)).isDirectory()),
    )
    .map((entry) => entry.name);
}
