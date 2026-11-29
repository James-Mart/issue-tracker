import { existsSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";

const AT = "2026-07-09T14:00:00.000Z";

/** Write `<dir>/<id>/effort.json` and an empty `idea.md`. */
export function writeEffortRecord(
  dir: string,
  effort: { id: string; partOf: string; title?: string } & Record<string, unknown>,
): void {
  mkdirSync(join(dir, effort.id), { recursive: true });
  writeFileSync(
    join(dir, effort.id, "effort.json"),
    JSON.stringify({ title: effort.id, ...effort }),
  );
  writeFileSync(join(dir, effort.id, "idea.md"), "");
}

/**
 * Write `<dir>/<effort>/roots/<id>/root.json`, creating the Effort in
 * `project` first when its directory does not hold one yet. `fields` are
 * stored root fields (`mergeBase`, `mergePolicy`, `workQueuedAt`, ...).
 */
export function writeWorkRoot(
  dir: string,
  root: { id: string; effort: string; project: string } & Record<string, unknown>,
): void {
  const { id, effort, project, ...fields } = root;
  if (!existsSync(join(dir, effort, "effort.json"))) {
    writeEffortRecord(dir, { id: effort, partOf: project });
  }
  mkdirSync(join(dir, effort, "roots", id), { recursive: true });
  writeFileSync(
    join(dir, effort, "roots", id, "root.json"),
    JSON.stringify({ id, order: 0, createdAt: AT, updatedAt: AT, ...fields }),
  );
}
