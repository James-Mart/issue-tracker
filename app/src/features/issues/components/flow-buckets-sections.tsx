import {
  cloneElement,
  isValidElement,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { IssueRecord } from "@server/schemas";
import { Button } from "@/components/ui/button";
import { Rail, type RailPassThroughProps, type RailSpine } from "@/components/ui/rail";
import { cn } from "@/lib/utils/cn";
import { issueRailNodeState } from "../lib/rail-state";
import {
  buildTreeRowIndexes,
  type TreeRowIndexes,
} from "../lib/tree-row-indexes";
import {
  flowItemNeedsAttention,
  type FlowBuckets,
  type FlowItem,
} from "../lib/flow";
import { BucketHeadingToggle } from "./section-heading-toggle";

export type FlowBucketKey = keyof FlowBuckets | "needsAttention";

export const FLOW_BUCKET_PREVIEW_LIMIT = 5;

/** Cockpit heading for work roots that can start implementation. */
export const READY_FOR_IMPLEMENTATION_LABEL = "Ready for implementation";

export type FlowBucketDef = {
  key: FlowBucketKey;
  label: string;
  empty?: string;
  hideWhenEmpty?: boolean;
  compact?: boolean;
  previewLimit?: number;
};

/** Cockpit bucket order and chrome. */
export const FLOW_BUCKET_DEFS: FlowBucketDef[] = [
  {
    key: "needsAttention",
    label: "Needs attention",
    hideWhenEmpty: true,
  },
  {
    key: "readyToLand",
    label: "Ready to land",
    hideWhenEmpty: true,
  },
  {
    key: "queue",
    label: "Queue",
    hideWhenEmpty: true,
  },
  {
    key: "ready",
    label: READY_FOR_IMPLEMENTATION_LABEL,
    hideWhenEmpty: true,
    compact: true,
  },
  {
    key: "recentlyMerged",
    label: "Recently merged",
    empty: "Nothing merged recently. Finish a Story to land it here.",
    hideWhenEmpty: true,
    previewLimit: FLOW_BUCKET_PREVIEW_LIMIT,
  },
];

/** Pull flagged rows into the virtual needs-attention bucket. */
export function partitionCockpitBuckets(buckets: FlowBuckets): {
  needsAttention: FlowItem[];
  buckets: FlowBuckets;
} {
  const needsAttention: FlowItem[] = [];
  const take = (items: FlowItem[]) => {
    const rest: FlowItem[] = [];
    for (const item of items) {
      if (flowItemNeedsAttention(item)) needsAttention.push(item);
      else rest.push(item);
    }
    return rest;
  };
  return {
    needsAttention,
    buckets: {
      readyToLand: take(buckets.readyToLand),
      ready: take(buckets.ready),
      // A flagged root stays in the queue at its position.
      queue: buckets.queue,
      recentlyMerged: take(buckets.recentlyMerged),
    },
  };
}

function bucketItems(
  key: FlowBucketKey,
  buckets: FlowBuckets,
  needsAttention: FlowItem[],
): FlowItem[] {
  if (key === "needsAttention") return needsAttention;
  return buckets[key];
}

type FlowBucketItemsRenderer = (
  items: FlowItem[],
  compact?: boolean,
  previewLimit?: number,
  bucketKey?: FlowBucketKey,
) => ReactNode;

function BucketList({
  bucketKey,
  items,
  renderRow,
  renderItems,
  compact,
  previewLimit,
}: {
  bucketKey: FlowBucketKey;
  items: FlowItem[];
  renderRow?: (item: FlowItem) => ReactNode;
  /** When set, renders the whole bucket body (e.g. cockpit project groups). */
  renderItems?: FlowBucketItemsRenderer;
  compact?: boolean;
  previewLimit?: number;
}) {
  if (renderItems) {
    return (
      <div className={compact ? "mt-2" : "mt-3"}>
        {renderItems(items, compact, previewLimit, bucketKey)}
      </div>
    );
  }

  return (
    <FlowPreviewedItems
      items={items}
      previewLimit={previewLimit}
      listClassName={compact ? "mt-2 gap-1" : "mt-3 gap-1.5"}
      renderItem={(item) => renderRow?.(item)}
    />
  );
}

/** List that shows `previewLimit` rows, then a Show all control for the rest. */
export function FlowPreviewedItems({
  items,
  issues = [],
  indexes,
  previewLimit,
  listClassName,
  renderItem,
  leading,
  asRail,
  liveItem,
  spine,
  railProps,
}: {
  items: FlowItem[];
  /** Snapshot used to build row indexes when `indexes` is omitted. */
  issues?: IssueRecord[];
  /** Prebuilt row indexes. When set, `issues` is not read. */
  indexes?: TreeRowIndexes;
  previewLimit?: number;
  listClassName?: string;
  renderItem: (item: FlowItem) => ReactNode;
  /** First node on a rail, ahead of the rows. */
  leading?: ReactNode;
  /** Cockpit lists: one spine, state disc on each row. */
  asRail?: boolean;
  /** When set, decides which rows light the spine. Defaults to in-flight rail state. */
  liveItem?: (item: FlowItem) => boolean;
  /** Headed groups clip the spine to the first and last ports. */
  spine?: RailSpine;
  /** Extra attributes on the rail element (data attributes, labels). */
  railProps?: RailPassThroughProps;
}) {
  const [showAll, setShowAll] = useState(false);
  const rowIndexes = useMemo(
    () => indexes ?? buildTreeRowIndexes(issues),
    [indexes, issues],
  );
  const capped =
    previewLimit != null && !showAll && items.length > previewLimit;
  const visible = capped ? items.slice(0, previewLimit) : items;
  const live = visible.some(
    (item) =>
      liveItem?.(item) ??
      issueRailNodeState(item.issue, item.state, rowIndexes) === "in-flight",
  );

  const leadingNode =
    leading != null && isValidElement(leading)
      ? cloneElement(leading, { key: "leading" })
      : leading;

  const rows = visible.flatMap((item) => {
    const row = renderItem(item);
    if (row == null) return [];
    if (asRail && isValidElement(row)) {
      return [cloneElement(row, { key: item.issue.id })];
    }
    return [<li key={item.issue.id}>{row}</li>];
  });

  return (
    <>
      {asRail ? (
        <Rail
          live={live}
          spine={spine}
          data-testid="flow-bucket-rail"
          data-live={live ? "true" : "false"}
          className={cn("flex flex-col", listClassName)}
          {...railProps}
        >
          {leadingNode}
          {rows}
        </Rail>
      ) : (
        <ul className={cn("flex list-none flex-col p-0", listClassName)}>
          {rows}
        </ul>
      )}
      {capped ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-1 min-h-11 font-mono text-xs text-muted-foreground"
          onClick={() => setShowAll(true)}
        >
          Show all
        </Button>
      ) : null}
    </>
  );
}

function FlowBucketSection({
  def,
  items,
  idPrefix,
  renderRow,
  renderItems,
  renderRecentlyMergedItems,
  collapsed,
  onToggle,
}: {
  def: FlowBucketDef;
  items: FlowItem[];
  idPrefix: string;
  renderRow?: (item: FlowItem) => ReactNode;
  renderItems?: FlowBucketItemsRenderer;
  renderRecentlyMergedItems?: FlowBucketItemsRenderer;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const headingId = `${idPrefix}-${def.key}`;
  const bodyId = `${headingId}-body`;
  const count = items.length;
  const hideWhenEmpty = def.hideWhenEmpty;
  const compact = def.compact;

  if (hideWhenEmpty && count === 0) return null;

  const body =
    count === 0 && def.empty ? (
      <p className="mt-3 text-sm text-muted-foreground">{def.empty}</p>
    ) : (
      <BucketList
        bucketKey={def.key}
        items={items}
        renderRow={renderRow}
        renderItems={
          def.key === "recentlyMerged" && renderRecentlyMergedItems
            ? renderRecentlyMergedItems
            : renderItems
        }
        compact={compact}
        previewLimit={def.previewLimit}
      />
    );

  return (
    <section key={def.key} aria-labelledby={headingId}>
      <BucketHeadingToggle
        id={headingId}
        label={def.label}
        count={count}
        compact={compact}
        expanded={!collapsed}
        onToggle={onToggle}
      />
      {!collapsed ? <div id={bodyId}>{body}</div> : null}
    </section>
  );
}

/**
 * Bucketed Flow lists: section chrome + empty copy. Surfaces supply each row
 * via `renderRow` or a bucket body via `renderItems` (cockpit project groups).
 */
export function FlowBucketsSections({
  buckets,
  idPrefix,
  renderRow,
  renderItems,
  renderRecentlyMergedItems,
  collapsedSectionKeys: controlledCollapsed,
  onToggleSection: controlledOnToggle,
  keys,
}: {
  buckets: FlowBuckets;
  idPrefix: string;
  renderRow?: (item: FlowItem) => ReactNode;
  /** Optional bucket body renderer; cockpit uses this for project grouping. */
  renderItems?: FlowBucketItemsRenderer;
  /** Flat Recently merged body. Other buckets keep `renderItems`. */
  renderRecentlyMergedItems?: FlowBucketItemsRenderer;
  collapsedSectionKeys?: ReadonlySet<FlowBucketKey>;
  onToggleSection?: (key: FlowBucketKey) => void;
  /** When set, only these buckets render, in `FLOW_BUCKET_DEFS` order. */
  keys?: readonly FlowBucketKey[];
}) {
  const [internalCollapsed, setInternalCollapsed] = useState<
    ReadonlySet<FlowBucketKey>
  >(() => new Set());

  const collapsedSectionKeys = controlledCollapsed ?? internalCollapsed;
  const onToggleSection =
    controlledOnToggle ??
    ((key: FlowBucketKey) => {
      setInternalCollapsed((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    });

  const { needsAttention, buckets: displayBuckets } =
    partitionCockpitBuckets(buckets);

  const defs = keys
    ? FLOW_BUCKET_DEFS.filter((def) => keys.includes(def.key))
    : FLOW_BUCKET_DEFS;

  return (
    <div className="flex flex-col gap-5">
      {defs.map((def) => (
        <FlowBucketSection
          key={def.key}
          def={def}
          items={bucketItems(def.key, displayBuckets, needsAttention)}
          idPrefix={idPrefix}
          renderRow={renderRow}
          renderItems={renderItems}
          renderRecentlyMergedItems={renderRecentlyMergedItems}
          collapsed={collapsedSectionKeys.has(def.key)}
          onToggle={() => onToggleSection(def.key)}
        />
      ))}
    </div>
  );
}
