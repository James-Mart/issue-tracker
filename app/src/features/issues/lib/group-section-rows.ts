import type { IssueRecord } from "@server/schemas";
import { parentOf } from "./build-tree";
import type { FlowItem } from "./flow";

export type SectionGroupHead =
  | { kind: "title"; rootId: string }
  | { kind: "card"; rootId: string }
  | { kind: "none" };

export type SectionGroup = {
  head: SectionGroupHead;
  items: FlowItem[];
};

type AnchoredGroup = SectionGroup & { anchor: number };

/**
 * One headed group per work root in `rows`, plus one rail for each run of
 * rows with no root. A group that includes the root's card sits where that
 * card already sits and the card leads; otherwise the group sits where the
 * root's first row already sits. Stories keep their relative order. Rows with
 * no root stay in the runs they already form.
 */
export function groupSectionRows(
  rows: readonly FlowItem[],
  byId: Map<string, IssueRecord>,
): SectionGroup[] {
  const roots = new Map<string, AnchoredGroup>();
  const unheaded: AnchoredGroup[] = [];
  let run: AnchoredGroup | null = null;

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const rootId = rootIdOfRow(row, byId);
    if (rootId == null) {
      if (run == null) {
        run = { head: { kind: "none" }, items: [], anchor: index };
        unheaded.push(run);
      }
      run.items.push(row);
      continue;
    }

    run = null;
    let group = roots.get(rootId);
    if (group == null) {
      group = {
        head:
          row.issue.kind === "root"
            ? { kind: "card", rootId }
            : { kind: "title", rootId },
        items: [],
        anchor: index,
      };
      roots.set(rootId, group);
    }

    if (row.issue.kind === "root") {
      group.head = { kind: "card", rootId };
      group.anchor = index;
      group.items.unshift(row);
    } else {
      group.items.push(row);
    }
  }

  return [...roots.values(), ...unheaded]
    .sort((left, right) => left.anchor - right.anchor)
    .map(({ head, items }) => ({ head, items }));
}

/** Work root card id, or the work root of a Story row. Other rows return null. */
function rootIdOfRow(
  row: FlowItem,
  byId: Map<string, IssueRecord>,
): string | null {
  if (row.issue.kind === "root") return row.issue.id;
  if (row.issue.kind !== "story") return null;
  const parentId = parentOf(row.issue);
  if (parentId == null) return null;
  const parent = byId.get(parentId);
  if (parent?.kind !== "root") return null;
  return parent.id;
}
