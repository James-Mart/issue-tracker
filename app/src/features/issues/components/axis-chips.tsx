import type {
  RetroStatus,
  ReviewStatus,
  RootStatus,
  StoryStatus,
} from "@server/schemas";
import type { BadgeProps } from "@/components/ui/badge";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils/cn";
import {
  RETRO_BADGE_VARIANT,
  RETRO_LABEL,
  REVIEW_BADGE_VARIANT,
  REVIEW_LABEL,
  ROOT_STATUS_BADGE_VARIANT,
  ROOT_STATUS_LABEL,
  STORY_STATUS_BADGE_VARIANT,
  STORY_STATUS_LABEL,
} from "../lib/derived";

export type AxisChip = {
  variant: NonNullable<BadgeProps["variant"]>;
  label: string;
  prefix?: string;
};

/**
 * Tracker review chip prefix, so the chip reads apart from the GitHub review
 * state on the pull request row.
 */
export const GATE_CHIP_PREFIX = "gate";

export function axisChipLabel(prefix: string, label: string): string {
  return `${prefix}: ${label}`;
}

/** Outline stamp is older than the outline's latest version. */
export const BEHIND_AXIS_CHIP: AxisChip = {
  variant: "warn",
  label: "behind",
};

/** Unarchived, unmerged work root with an unarchived derived work root. */
export const SUPERSEDED_AXIS_CHIP: AxisChip = {
  variant: "secondary",
  label: "superseded",
};

/** Shared status/axis chip row (status, review, retro, …). */
export function AxisChips({
  chips,
  className,
}: {
  chips: AxisChip[];
  className?: string;
}) {
  if (chips.length === 0) return null;

  return (
    <span className={cn("flex items-center gap-1.5", className)}>
      {chips.map((chip) => {
        const key = chip.prefix
          ? `${chip.prefix}:${chip.label}`
          : chip.label;
        return (
          <Badge key={key} variant={chip.variant}>
            {chip.prefix ? axisChipLabel(chip.prefix, chip.label) : chip.label}
          </Badge>
        );
      })}
    </span>
  );
}

export function StoryAxisChips({
  storyStatus,
  review,
  reviewStale,
  retro,
  needsRebase,
  superseded,
  behind,
  className,
}: {
  storyStatus?: StoryStatus;
  review?: ReviewStatus;
  reviewStale?: boolean;
  retro?: RetroStatus;
  needsRebase?: string;
  superseded?: boolean;
  behind?: boolean;
  className?: string;
}) {
  const chips: AxisChip[] = [];
  if (storyStatus) {
    chips.push({
      variant: STORY_STATUS_BADGE_VARIANT[storyStatus],
      label: STORY_STATUS_LABEL[storyStatus],
    });
  }
  if (superseded) chips.push(SUPERSEDED_AXIS_CHIP);
  if (review) {
    chips.push({
      variant: REVIEW_BADGE_VARIANT[review],
      label: REVIEW_LABEL[review],
      prefix: GATE_CHIP_PREFIX,
    });
  }
  if (reviewStale) {
    chips.push({
      variant: "warn",
      label: "stale",
      prefix: GATE_CHIP_PREFIX,
    });
  }
  if (needsRebase) {
    chips.push({
      variant: "warn",
      label: needsRebase,
      prefix: "needsRebase",
    });
  }
  if (retro) {
    chips.push({
      variant: RETRO_BADGE_VARIANT[retro],
      label: RETRO_LABEL[retro],
      prefix: "retro",
    });
  }
  if (behind) chips.push(BEHIND_AXIS_CHIP);
  return <AxisChips chips={chips} className={className} />;
}

export function RootAxisChips({
  rootStatus,
  behind,
  superseded,
  className,
}: {
  rootStatus?: RootStatus;
  behind?: boolean;
  superseded?: boolean;
  className?: string;
}) {
  const chips: AxisChip[] = [];
  if (rootStatus) {
    chips.push({
      variant: ROOT_STATUS_BADGE_VARIANT[rootStatus],
      label: ROOT_STATUS_LABEL[rootStatus],
    });
  }
  if (superseded) chips.push(SUPERSEDED_AXIS_CHIP);
  if (behind) chips.push(BEHIND_AXIS_CHIP);
  return <AxisChips chips={chips} className={className} />;
}
