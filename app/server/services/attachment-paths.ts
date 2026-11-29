import { existsSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { issueDir } from "./issues-file.js";

export function attachmentsDir(id: string): string {
  return join(issueDir(id), "attachments");
}

/** Absolute on-disk path for `<issue directory>/attachments/<name>`. */
export function attachmentPath(id: string, name: string): string {
  return join(attachmentsDir(id), name);
}

export function attachmentFilenames(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isFile())
    .sort();
}
