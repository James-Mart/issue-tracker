import { parseIssue, type Issue } from "../schemas.js";
import { formatZodError } from "../schemas/issue.js";
import { workRootRecordSchema } from "../schemas/work-root.js";
import type { ParsedIssue } from "./issues-file.js";

export type RootIssue = Extract<Issue, { kind: "root" }>;

/** The Effort a `root.json` sits in, and that Effort's Project. */
export interface WorkRootPlacement {
  effortId: string;
  projectId: string;
}

/** The graph record for one `root.json`, or the problem that keeps it out. */
export function parseWorkRootText(
  id: string,
  text: string,
  placement: WorkRootPlacement,
): ParsedIssue {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { problem: { id, message: `invalid root.json: ${detail}` } };
  }
  const record = workRootRecordSchema.safeParse(raw);
  if (!record.success) {
    return { problem: { id, message: formatZodError(record.error, "invalid root.json") } };
  }
  const { mergeBase, ...stored } = record.data;
  if (stored.id !== id) {
    return {
      problem: { id, message: `root.json id "${stored.id}" does not match directory name` },
    };
  }
  const parsed = parseIssue({
    ...stored,
    kind: "root",
    partOf: placement.projectId,
    effort: placement.effortId,
    title: id,
    ...(mergeBase !== undefined ? { mergeBaseOverride: mergeBase } : {}),
  });
  if (!parsed.ok) return { problem: { id, message: parsed.message } };
  return { issue: parsed.issue };
}

/** `root.json` text for a root: its stored fields only. */
export function workRootRecordText(root: RootIssue): string {
  const { kind: _kind, partOf: _partOf, effort: _effort, title: _title, mergeBaseOverride, ...stored } =
    root;
  const record = workRootRecordSchema.parse({ ...stored, mergeBase: mergeBaseOverride });
  return `${JSON.stringify(record, null, 2)}\n`;
}
