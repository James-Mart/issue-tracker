import type { ConversationChannel, Issue, IssueKind } from "./schemas.js";

/**
 * Epic, work root, or Story: the kinds that can be a work root and carry the
 * work-queue and merge-setting fields. A Story is a work root only at Project
 * level.
 */
export function isWorkRootKind<T extends { kind: IssueKind }>(
  issue: T | undefined,
): issue is Extract<T, { kind: "epic" | "root" | "story" }> {
  return issue?.kind === "epic" || issue?.kind === "root" || issue?.kind === "story";
}

/** Epic or work root: the kinds that hold Stories directly. */
export function isStoryContainer<T extends { kind: IssueKind }>(
  issue: T | undefined,
): issue is Extract<T, { kind: "epic" | "root" }> {
  return issue?.kind === "epic" || issue?.kind === "root";
}

export const KIND_LABEL: Record<IssueKind, string> = {
  project: "Project",
  epic: "Epic",
  idea: "Idea",
  root: "Work root",
  story: "Story",
  task: "Task",
  review: "Review",
  outline: "Outline",
};

/** Per-kind field/affordance flags. Prefer these over ad-hoc `in` / kind checks. */
export const KIND_CAPABILITIES = {
  project: {
    partOf: false,
    /** Detail/edit UI shows the partOf field (distinct from storing partOf). */
    detailPartOf: false,
    archived: false,
    assignee: false,
    attention: false,
    attachments: true,
    /** Detail UI offers the attachments panel and upload (distinct from storing attachments). */
    detailAttachments: true,
    validationCaptures: false,
    comments: true,
    // CLI `comment` and detail comments UI are narrower than comments storage
    // (project has comments storage, not comment).
    comment: false,
    worktree: false,
  },
  idea: {
    partOf: true,
    // Ideas keep partOf on disk (project parent) but omit it from detail/edit chrome.
    detailPartOf: false,
    archived: true,
    assignee: false,
    attention: false,
    attachments: true,
    detailAttachments: true,
    validationCaptures: false,
    comments: true,
    comment: true,
    worktree: false,
  },
  epic: {
    partOf: true,
    detailPartOf: true,
    archived: true,
    assignee: false,
    attention: true,
    attachments: true,
    detailAttachments: true,
    validationCaptures: false,
    comments: true,
    comment: true,
    worktree: false,
  },
  // A work root's spec is its Effort's outline.
  root: {
    partOf: true,
    detailPartOf: false,
    archived: true,
    assignee: false,
    attention: true,
    attachments: false,
    detailAttachments: false,
    validationCaptures: false,
    comments: false,
    comment: false,
    worktree: false,
  },
  story: {
    partOf: true,
    detailPartOf: true,
    archived: true,
    assignee: false,
    attention: true,
    attachments: true,
    detailAttachments: true,
    validationCaptures: true,
    comments: true,
    comment: true,
    worktree: true,
  },
  task: {
    partOf: true,
    detailPartOf: true,
    archived: true,
    assignee: true,
    attention: true,
    attachments: true,
    detailAttachments: true,
    validationCaptures: true,
    comments: true,
    comment: true,
    worktree: false,
  },
  review: {
    partOf: true,
    detailPartOf: false,
    archived: true,
    assignee: false,
    attention: false,
    attachments: false,
    detailAttachments: false,
    validationCaptures: false,
    comments: true,
    comment: true,
    worktree: true,
  },
  outline: {
    partOf: true,
    detailPartOf: false,
    archived: true,
    assignee: false,
    attention: false,
    // Only replay bundles, their backups, and held captures; see `outline-attachments.ts`.
    attachments: true,
    detailAttachments: false,
    validationCaptures: false,
    comments: false,
    comment: false,
    worktree: false,
  },
} as const satisfies Record<
  IssueKind,
  {
    partOf: boolean;
    detailPartOf: boolean;
    archived: boolean;
    assignee: boolean;
    attention: boolean;
    attachments: boolean;
    detailAttachments: boolean;
    validationCaptures: boolean;
    comments: boolean;
    comment: boolean;
    worktree: boolean;
  }
>;

/** Workflow channel an issue offers for anchored conversations, if any. */
export function channelForIssue(
  issue: Extract<Issue, { kind: "story" }>,
  parentKind: IssueKind,
): ConversationChannel | undefined;
export function channelForIssue(
  issue: Exclude<Issue, { kind: "story" }>,
): ConversationChannel | undefined;
export function channelForIssue(
  issue: Issue,
  parentKind?: IssueKind,
): ConversationChannel | undefined {
  switch (issue.kind) {
    case "idea":
    case "outline":
      return "planning";
    case "epic":
    case "root":
      return "implementing";
    case "story":
      return parentKind === "project" ? "implementing" : undefined;
    default:
      return undefined;
  }
}

/**
 * Outlines run decomposer, reconcile, and check sessions on `decomposition`
 * and the handed-off mockup author on `mockups`, beside their planning channel.
 */
export function offersOutlineChannels(issue: Issue): boolean {
  return issue.kind === "outline";
}

/** Review conversations (review taskers, question researchers) anchor to the review issue. */
export function offersReviewChannel(issue: Issue): boolean {
  return issue.kind === "review";
}

export type AttentionIssue = Extract<
  Issue,
  { kind: "epic" | "root" | "story" | "task" }
>;
export type ArchivableIssue = Extract<
  Issue,
  { kind: "epic" | "idea" | "root" | "story" | "task" | "review" | "outline" }
>;
export type AssigneeIssue = Extract<Issue, { kind: "task" }>;

export type KindCapability = keyof (typeof KIND_CAPABILITIES)[IssueKind];

type KindWithCapability<C extends KindCapability> = {
  [K in IssueKind]: (typeof KIND_CAPABILITIES)[K][C] extends true ? K : never;
}[IssueKind];

export type WorktreeIssue = Extract<Issue, { kind: KindWithCapability<"worktree"> }>;

export function hasWorktree(issue: Issue): issue is WorktreeIssue {
  return KIND_CAPABILITIES[issue.kind].worktree;
}

/** Capabilities that refuse with a user-facing validation error. */
export type RefuseableCapability =
  | "attachments"
  | "comments"
  | "worktree"
  | "validationCaptures";

export function kindHas(kind: IssueKind, capability: KindCapability): boolean {
  return KIND_CAPABILITIES[kind][capability];
}

export function articleForKind(kind: IssueKind): "a" | "an" {
  return kind === "epic" || kind === "idea" || kind === "outline" ? "an" : "a";
}

function capabilitySubject(capability: RefuseableCapability): string {
  switch (capability) {
    case "attachments":
      return "attachments are";
    case "comments":
      return "comments are";
    case "worktree":
      return "worktrees are";
    case "validationCaptures":
      return "validation captures are";
  }
}

export function kindCapabilityRefusal(
  kind: IssueKind,
  capability: RefuseableCapability,
): string {
  return `${capabilitySubject(capability)} not allowed on ${articleForKind(kind)} ${KIND_LABEL[kind]}`;
}

export function hasAttention(issue: Issue): issue is AttentionIssue {
  return KIND_CAPABILITIES[issue.kind].attention;
}

export function hasAssignee(issue: Issue): issue is AssigneeIssue {
  return KIND_CAPABILITIES[issue.kind].assignee;
}

export function hasArchived(issue: Issue): issue is ArchivableIssue {
  return KIND_CAPABILITIES[issue.kind].archived;
}

export function hasPartOf(
  issue: Issue,
): issue is Extract<Issue, { partOf: string }> {
  return KIND_CAPABILITIES[issue.kind].partOf;
}
