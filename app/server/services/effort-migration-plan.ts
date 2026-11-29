import { existsSync, readdirSync, readFileSync } from "fs";
import { join, relative } from "path";
import { z } from "zod";
import { issuesDir } from "../config.js";
import { conversationMetaSchema } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import { parseLegacyIssue, type LegacyIssue } from "../schemas/legacy-issue.js";
import { storedConversationMetas } from "./conversation-ids.js";
import { readDelegationLines } from "./delegation-log.js";
import { containedIssueRecords } from "./effort-contents.js";
import {
  effortForWork,
  effortFromIdea,
  effortFromOutline,
  pullRequestRoot,
  pullRequestStory,
  reviewUnderStory,
  rootFromEpic,
  rootFromStory,
  storyInRoot,
  taskInEffort,
  type Epic,
  type Idea,
  type Outline,
  type Review,
  type Story,
} from "./effort-migration-records.js";
import { effortIds, effortRecordText, isEffortDirectory, readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { serializeIssue } from "./issues.js";
import { locateAllRecords, locateIssue } from "./issues-file.js";
import { uniqueAttachmentBasename } from "./named-file-store.js";
import { isOutlineAttachmentName } from "./outline-attachments.js";
import { storeDirectoryNames } from "./store-directories.js";
import { readLogLines, stringField } from "./story-comment-move.js";
import type { RootIssue } from "./work-root-record.js";

const issueIdMapSchema = z.record(z.string().min(1), z.string().min(1));

/**
 * One idempotent change to the store. Paths are relative to the issues store,
 * so a copied store resumes against its own files. Every `remove` runs after
 * every other step, so a `copy` source is still there when a run resumes.
 */
export const migrationStepSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("write"), path: z.string().min(1), text: z.string() }),
  z.object({ op: z.literal("copy"), from: z.string().min(1), to: z.string().min(1) }),
  z.object({ op: z.literal("move"), from: z.string().min(1), to: z.string().min(1) }),
  z.object({ op: z.literal("remove"), path: z.string().min(1) }),
  z.object({ op: z.literal("meta"), meta: conversationMetaSchema }),
  z.object({
    op: z.literal("delegations"),
    conversationId: z.string().min(1),
    issueIds: issueIdMapSchema,
  }),
  z.object({ op: z.literal("delegation-index"), issueIds: issueIdMapSchema }),
]);

export type MigrationStep = z.infer<typeof migrationStepSchema>;

export const effortMigrationPlanSchema = z.object({
  efforts: z.array(z.string().min(1)),
  steps: z.array(migrationStepSchema),
});

export type EffortMigrationPlan = z.infer<typeof effortMigrationPlanSchema>;

/** One Effort this plan writes, and the legacy issues its artifacts come from. */
interface PlannedEffort {
  effort: Effort;
  /** The legacy issue whose directory becomes the Effort's directory. */
  inPlace?: Idea | Outline;
  idea?: Idea;
  outline?: Outline;
  /** An Epic whose description is the Effort's idea text. */
  ideaTextEpic?: Epic;
  /** Epics whose comments and attachments fold into the Effort. */
  epics: Epic[];
}

interface Planning {
  legacy: Map<string, LegacyIssue>;
  /** Every id and Effort directory in the store, plus each id this plan claims. */
  taken: Set<string>;
  efforts: Map<string, PlannedEffort>;
  effortOfRoot: Map<string, string>;
  rootOfStory: Map<string, string>;
  /** Idea with Outlines → the earliest Outline's Effort. */
  ideaEffort: Map<string, string>;
  /** Project-level root Story → its new work root. */
  storyRoot: Map<string, string>;
  roots: RootIssue[];
  reviewedStories: Set<string>;
  steps: MigrationStep[];
  removals: Set<string>;
}

function refuse(id: string, reason: string): never {
  throw new IssueError("validation", `cannot regroup the store into Efforts: ${id}: ${reason}`);
}

function onDisk(path: string): boolean {
  return existsSync(join(issuesDir, path));
}

function entryNames(dir: string): string[] {
  return onDisk(dir) ? readdirSync(join(issuesDir, dir)).sort() : [];
}

function legacyIssuesOfKind<K extends LegacyIssue["kind"]>(
  planning: Planning,
  kind: K,
): Extract<LegacyIssue, { kind: K }>[] {
  return [...planning.legacy.values()].filter(
    (issue): issue is Extract<LegacyIssue, { kind: K }> => issue.kind === kind,
  );
}

function byCreated(a: LegacyIssue, b: LegacyIssue): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/**
 * Every top-level `issue.json`. One that does not parse, or a directory that
 * is neither an issue nor an Effort, stops the migration.
 */
function readLegacyIssues(): Map<string, LegacyIssue> {
  const legacy = new Map<string, LegacyIssue>();
  for (const id of storeDirectoryNames()) {
    if (isEffortDirectory(id)) continue;
    const path = join(issuesDir, id, "issue.json");
    if (!existsSync(path)) refuse(id, "directory has no issue.json and is not an Effort");
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path, "utf8"));
    } catch (err) {
      refuse(id, `invalid issue.json: ${err instanceof Error ? err.message : String(err)}`);
    }
    const parsed = parseLegacyIssue(raw);
    if (!parsed.ok) refuse(id, parsed.message);
    if (parsed.issue.id !== id) refuse(id, `issue.json id "${parsed.issue.id}" does not match directory name`);
    legacy.set(id, parsed.issue);
  }
  return legacy;
}

function claimId(planning: Planning, id: string, forId: string): string {
  if (planning.taken.has(id)) refuse(forId, `id "${id}" is already in the store`);
  planning.taken.add(id);
  return id;
}

function addEffort(planning: Planning, planned: PlannedEffort): void {
  planning.efforts.set(planned.effort.id, planned);
}

/**
 * A work root's `order` is unique among its Project's roots. Epics and root
 * Stories already share one Project order, so each keeps its own unless a
 * root that is already in an Effort holds it.
 */
function rootOrderClaimer(): (projectId: string, preferred?: number) => number {
  const taken = new Map<string, Set<number>>();
  const takenIn = (projectId: string) => {
    let orders = taken.get(projectId);
    if (!orders) taken.set(projectId, (orders = new Set()));
    return orders;
  };
  for (const effortId of effortIds()) {
    const orders = takenIn(readEffort(effortId).partOf);
    for (const record of containedIssueRecords(effortId)) {
      if (record.fileName === "root.json" && typeof record.raw.order === "number") {
        orders.add(record.raw.order);
      }
    }
  }
  return (projectId, preferred) => {
    const orders = takenIn(projectId);
    const order =
      preferred !== undefined && !orders.has(preferred)
        ? preferred
        : Math.max(-1, ...orders) + 1;
    orders.add(order);
    return order;
  };
}

function legacyOutline(planning: Planning, id: string | undefined): Outline | undefined {
  const issue = id === undefined ? undefined : planning.legacy.get(id);
  return issue?.kind === "outline" ? issue : undefined;
}

function assignIdeasAndOutlines(planning: Planning): void {
  const outlinesOf = new Map<string, Outline[]>();
  const orphanOutlines: Outline[] = [];
  for (const outline of legacyIssuesOfKind(planning, "outline")) {
    const idea = outline.sourceIdea ? planning.legacy.get(outline.sourceIdea) : undefined;
    if (idea?.kind !== "idea") {
      orphanOutlines.push(outline);
      continue;
    }
    outlinesOf.set(idea.id, [...(outlinesOf.get(idea.id) ?? []), outline]);
  }
  const placementRoot = (rootId: string) => planning.storyRoot.get(rootId) ?? rootId;
  for (const idea of legacyIssuesOfKind(planning, "idea")) {
    const outlines = (outlinesOf.get(idea.id) ?? []).sort(byCreated);
    if (outlines.length === 0) {
      addEffort(planning, { effort: effortFromIdea(idea), inPlace: idea, idea, epics: [] });
      continue;
    }
    planning.ideaEffort.set(idea.id, outlines[0]!.id);
    planning.removals.add(idea.id);
    outlines.forEach((outline, index) => {
      const planQueuedAt = index === 0 ? idea.planQueuedAt : undefined;
      const effort = effortFromOutline(outline, idea, planQueuedAt, placementRoot);
      addEffort(planning, { effort, inPlace: outline, idea, outline, epics: [] });
    });
  }
  for (const outline of orphanOutlines) {
    const effort = effortFromOutline(outline, undefined, undefined, placementRoot);
    addEffort(planning, { effort, inPlace: outline, outline, epics: [] });
  }
}

function isRootStory(planning: Planning, story: Story): boolean {
  return !story.stackedOn && planning.legacy.get(story.partOf)?.kind === "project";
}

/** The Effort an Epic or root Story's work root joins: its Outline's, else one minted for it. */
function effortForRoot(
  planning: Planning,
  outlineId: string | undefined,
  mint: () => PlannedEffort,
): Effort {
  const outline = legacyOutline(planning, outlineId);
  if (outline) return planning.efforts.get(outline.id)!.effort;
  const planned = mint();
  addEffort(planning, planned);
  return planned.effort;
}

/** Claimed before Outlines become Efforts: a placement chain can name a root Story. */
function claimStoryRootIds(planning: Planning): Story[] {
  const rootStories = legacyIssuesOfKind(planning, "story").filter((story) => isRootStory(planning, story));
  for (const story of rootStories) {
    planning.storyRoot.set(story.id, claimId(planning, `${story.id}-root`, story.id));
  }
  return rootStories;
}

function assignRoots(planning: Planning, rootStories: Story[]): void {
  const claimOrder = rootOrderClaimer();
  const sources = [...legacyIssuesOfKind(planning, "epic"), ...rootStories].sort(
    (a, b) => a.order - b.order || a.id.localeCompare(b.id),
  );
  for (const source of sources) {
    if (source.kind === "epic") {
      const effort = effortForRoot(planning, source.sourceOutline?.outline, () => ({
        effort: effortForWork(claimId(planning, `${source.id}-effort`, source.id), source, {
          mergeBase: source.mergeBaseOverride,
          mergePolicy: source.mergePolicy,
        }),
        ideaTextEpic: source,
        epics: [],
      }));
      planning.efforts.get(effort.id)!.epics.push(source);
      planning.removals.add(source.id);
      planning.roots.push(rootFromEpic(source, effort, claimOrder(effort.partOf, source.order)));
      planning.effortOfRoot.set(source.id, effort.id);
      continue;
    }
    const rootId = planning.storyRoot.get(source.id)!;
    const { title, partOf, archived } = source;
    const effort = effortForRoot(planning, source.sourceOutline?.outline, () => ({
      effort: effortForWork(
        claimId(planning, `${source.id}-effort`, source.id),
        { title, partOf, archived },
        { mergeBase: source.mergeBaseOverride, mergePolicy: source.mergePolicy },
      ),
      epics: [],
    }));
    planning.roots.push(rootFromStory(source, rootId, effort, claimOrder(effort.partOf, source.order)));
    planning.effortOfRoot.set(rootId, effort.id);
  }
  for (const review of legacyIssuesOfKind(planning, "review")) {
    if (review.story) continue;
    if (!review.pr) refuse(review.id, "review needs a story or a pull request");
    const effort = effortForWork(claimId(planning, `${review.id}-effort`, review.id), review, {
      mergeBase: review.pr.baseRef,
    });
    addEffort(planning, { effort, epics: [] });
    const rootId = claimId(planning, `${review.id}-root`, review.id);
    planning.roots.push(pullRequestRoot(review, rootId, effort, claimOrder(effort.partOf)));
    planning.effortOfRoot.set(rootId, effort.id);
  }
}

/** The work root a legacy Story lands in: its Epic, or its stack's root Story's root. */
function rootOfLegacyStory(planning: Planning, story: Story): string {
  const seen = new Set<string>();
  let current = story;
  for (;;) {
    const parent = planning.legacy.get(current.partOf);
    if (parent?.kind === "epic") return parent.id;
    if (parent?.kind !== "project") refuse(story.id, `partOf "${current.partOf}" is not an Epic or Project`);
    if (!current.stackedOn) return planning.storyRoot.get(current.id)!;
    if (seen.has(current.id)) refuse(story.id, "stackedOn cycle");
    seen.add(current.id);
    const next = planning.legacy.get(current.stackedOn);
    if (next?.kind !== "story") refuse(story.id, `stackedOn "${current.stackedOn}" is not a Story`);
    current = next;
  }
}

function itemDir(effortId: string, id: string): string {
  return join(effortId, "items", id);
}

/**
 * Where a Story sits once regrouped: its Effort and store-relative directory,
 * and the directory it sits in now.
 */
function storyPlacement(
  planning: Planning,
  storyId: string,
  forId: string,
): { effortId: string; dir: string; currentDir: string } {
  const rootId = planning.rootOfStory.get(storyId);
  if (rootId) {
    const effortId = planning.effortOfRoot.get(rootId)!;
    return { effortId, dir: itemDir(effortId, storyId), currentDir: storyId };
  }
  const located = locateIssue(storyId);
  if (located?.effortId === undefined) refuse(forId, `story "${storyId}" is not in the store`);
  const dir = relative(issuesDir, located.dir);
  return { effortId: located.effortId, dir, currentDir: dir };
}

function planReviewMove(
  planning: Planning,
  review: Review,
  storyId: string,
  storyDir: string,
  storyCurrentDir: string,
): void {
  const dir = join(storyDir, "review");
  if (onDisk(join(storyCurrentDir, "review")) || planning.reviewedStories.has(storyId)) {
    refuse(review.id, `story "${storyId}" already has a review`);
  }
  planning.reviewedStories.add(storyId);
  planning.steps.push(
    { op: "move", from: review.id, to: dir },
    { op: "write", path: join(dir, "review.json"), text: serializeIssue(reviewUnderStory(review, storyId)) },
  );
  planning.removals.add(join(dir, "issue.json"));
}

/** A review already stored under a legacy Story moves with it and drops its pull-request source. */
function nestedReviewRewrite(storyId: string, storyDir: string): MigrationStep | undefined {
  const path = join(storyId, "review", "review.json");
  if (!onDisk(path)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(issuesDir, path), "utf8"));
  } catch {
    refuse(storyId, `${path} is not JSON`);
  }
  const parsed = parseLegacyIssue(raw);
  if (!parsed.ok || parsed.issue.kind !== "review") refuse(storyId, `${path} is not a review`);
  return {
    op: "write",
    path: join(storyDir, "review", "review.json"),
    text: serializeIssue(reviewUnderStory(parsed.issue, storyId)),
  };
}

function planRootRecords(planning: Planning): void {
  for (const root of planning.roots) {
    planning.steps.push({
      op: "write",
      path: join(planning.effortOfRoot.get(root.id)!, "roots", root.id, "root.json"),
      text: serializeIssue(root),
    });
  }
}

function planStoryMoves(planning: Planning): void {
  const stories = legacyIssuesOfKind(planning, "story");
  for (const story of stories) planning.rootOfStory.set(story.id, rootOfLegacyStory(planning, story));
  const prUrlOfStory = new Map<string, string>();
  for (const review of legacyIssuesOfKind(planning, "review")) {
    if (review.story && review.pr) prUrlOfStory.set(review.story, review.pr.url);
  }
  for (const story of stories) {
    const rootId = planning.rootOfStory.get(story.id)!;
    const dir = itemDir(planning.effortOfRoot.get(rootId)!, story.id);
    const epic = planning.legacy.get(story.partOf);
    const epicVersion = epic?.kind === "epic" ? epic.sourceOutline?.version : undefined;
    const moved = storyInRoot(story, rootId, epicVersion, prUrlOfStory.get(story.id));
    planning.steps.push(
      { op: "move", from: story.id, to: dir },
      { op: "write", path: join(dir, "issue.json"), text: serializeIssue(moved) },
    );
    const nested = nestedReviewRewrite(story.id, dir);
    if (nested) planning.steps.push(nested);
  }
}

function planTaskMoves(planning: Planning): void {
  for (const task of legacyIssuesOfKind(planning, "task")) {
    const dir = itemDir(storyPlacement(planning, task.partOf, task.id).effortId, task.id);
    planning.steps.push(
      { op: "move", from: task.id, to: dir },
      { op: "write", path: join(dir, "issue.json"), text: serializeIssue(taskInEffort(task)) },
    );
  }
}

/** Each Review moves under its Story; one without a Story gets the outside pull request's locked Story. */
function planReviewMoves(planning: Planning): void {
  for (const review of legacyIssuesOfKind(planning, "review")) {
    if (review.story) {
      const story = storyPlacement(planning, review.story, review.id);
      planReviewMove(planning, review, review.story, story.dir, story.currentDir);
      continue;
    }
    const storyId = claimId(planning, `${review.id}-story`, review.id);
    const rootId = `${review.id}-root`;
    const dir = itemDir(planning.effortOfRoot.get(rootId)!, storyId);
    const story = pullRequestStory(review, review.pr!, storyId, rootId);
    planning.steps.push(
      { op: "write", path: join(dir, "issue.json"), text: serializeIssue(story) },
      { op: "write", path: join(dir, "description.md"), text: `# ${story.title}\n` },
    );
    planReviewMove(planning, review, storyId, dir, dir);
  }
}

function commentLines(path: string): { at: string; line: string }[] {
  return readLogLines(join(issuesDir, path)).map(({ text, record }) => {
    if (!record) refuse(path, "a comment log line is not a JSON object");
    const at = stringField(record, "at");
    if (at === undefined) refuse(path, "a comment log line has no `at`");
    return { at, line: text };
  });
}

/** The Idea's, the Outline's, and each folded Epic's comment logs, ordered by time. */
function planCommentLog(planning: Planning, planned: PlannedEffort): void {
  const dest = join(planned.effort.id, "comments.jsonl");
  const sources = [planned.idea, planned.outline, ...planned.epics]
    .filter((issue): issue is Idea | Outline | Epic => issue !== undefined)
    .map((issue) => join(issue.id, "comments.jsonl"))
    .filter(onDisk);
  if (sources.length === 0 || (sources.length === 1 && sources[0] === dest)) return;
  if (sources.length === 1) {
    planning.steps.push({ op: "copy", from: sources[0]!, to: dest });
    return;
  }
  const lines = sources.flatMap(commentLines).sort((a, b) => a.at.localeCompare(b.at));
  planning.steps.push({ op: "write", path: dest, text: lines.map(({ line }) => `${line}\n`).join("") });
}

/** Idea text, idea files, and mockup files the Idea held, plus each folded Epic's files. */
function planIdeaArtifacts(planning: Planning, planned: PlannedEffort, outlineFiles: Set<string>): void {
  const dir = planned.effort.id;
  const { idea, ideaTextEpic } = planned;
  const textSource = idea ?? ideaTextEpic;
  const description = textSource && join(textSource.id, "description.md");
  const ideaInPlace = planned.inPlace?.kind === "idea";
  if (description && onDisk(description)) {
    planning.steps.push({ op: ideaInPlace ? "move" : "copy", from: description, to: join(dir, "idea.md") });
  } else {
    planning.steps.push({ op: "write", path: join(dir, "idea.md"), text: "" });
  }
  const ideaFiles: string[] = [];
  if (idea) {
    const attachments = join(idea.id, "attachments");
    for (const name of entryNames(attachments)) {
      const toOutline = isOutlineAttachmentName(name);
      if (toOutline && outlineFiles.has(name)) continue;
      if (toOutline) outlineFiles.add(name);
      else ideaFiles.push(name);
      planning.steps.push({
        op: ideaInPlace ? "move" : "copy",
        from: join(attachments, name),
        to: join(dir, toOutline ? "outline" : "idea", name),
      });
    }
    if (ideaInPlace) planning.removals.add(attachments);
  }
  for (const epic of planned.epics) {
    const attachments = join(epic.id, "attachments");
    for (const name of entryNames(attachments)) {
      const stored = uniqueAttachmentBasename(name, ideaFiles);
      ideaFiles.push(stored);
      planning.steps.push({ op: "copy", from: join(attachments, name), to: join(dir, "idea", stored) });
    }
  }
}

/** Saved bodies, the draft, and mockup files, moved into the Effort's `outline/`. */
function planOutlineArtifacts(planning: Planning, outline: Outline): Set<string> {
  const dir = outline.id;
  const outlineDir = join(dir, "outline");
  const latest = join(dir, "description.md");
  if (!onDisk(latest)) refuse(outline.id, "outline is missing description.md");
  for (const name of entryNames(join(dir, "versions"))) {
    const version = /^([1-9]\d*)\.md$/.exec(name)?.[1];
    if (version === undefined || Number(version) >= outline.bodyVersion) continue;
    planning.steps.push({ op: "move", from: join(dir, "versions", name), to: join(outlineDir, name) });
  }
  planning.steps.push({ op: "move", from: latest, to: join(outlineDir, `${outline.bodyVersion}.md`) });
  for (const name of ["draft.json", "draft-predated.json"]) {
    if (onDisk(join(dir, name))) {
      planning.steps.push({ op: "move", from: join(dir, name), to: join(outlineDir, name) });
    }
  }
  const files = new Set<string>();
  for (const name of entryNames(join(dir, "attachments"))) {
    files.add(name);
    planning.steps.push({ op: "move", from: join(dir, "attachments", name), to: join(outlineDir, name) });
  }
  for (const name of ["versions", "attachments", "draft.md"]) planning.removals.add(join(dir, name));
  return files;
}

function planEffortArtifacts(planning: Planning, planned: PlannedEffort): void {
  const outlineFiles = planned.outline ? planOutlineArtifacts(planning, planned.outline) : new Set<string>();
  planIdeaArtifacts(planning, planned, outlineFiles);
  planCommentLog(planning, planned);
  planning.steps.push({
    op: "write",
    path: join(planned.effort.id, "effort.json"),
    text: effortRecordText(planned.effort),
  });
  if (planned.inPlace) planning.removals.add(join(planned.inPlace.id, "issue.json"));
}

/**
 * Sessions on an Idea that split into Outlines move to the earliest one's
 * Effort, and so do delegations spawned for it. Implementing sessions on a
 * root Story move to its work root.
 */
function planSessions(planning: Planning): void {
  const issueIds = Object.fromEntries(planning.ideaEffort);
  const spawnedForIdea = (conversationId: string) =>
    planning.ideaEffort.size > 0 &&
    readDelegationLines(conversationId).some(
      (line) =>
        line.kind === "start" &&
        line.record.issueId !== undefined &&
        planning.ideaEffort.has(line.record.issueId),
    );
  for (const meta of storedConversationMetas()) {
    const issueId =
      meta.issueId &&
      (planning.ideaEffort.get(meta.issueId) ??
        (meta.channel === "implementing" ? planning.storyRoot.get(meta.issueId) : undefined));
    if (issueId) planning.steps.push({ op: "meta", meta: { ...meta, issueId } });
    if (spawnedForIdea(meta.id)) {
      planning.steps.push({ op: "delegations", conversationId: meta.id, issueIds });
    }
  }
  if (planning.ideaEffort.size > 0) planning.steps.push({ op: "delegation-index", issueIds });
}

/**
 * Every step that regroups the legacy store into Efforts, in the order they
 * run. Nothing is written; a store that cannot be regrouped is refused here.
 */
export function planEffortMigration(): EffortMigrationPlan {
  const legacy = readLegacyIssues();
  const taken = new Set([
    ...storeDirectoryNames(),
    ...locateAllRecords().records.map((record) => record.id),
  ]);
  const planning: Planning = {
    legacy,
    taken,
    efforts: new Map(),
    effortOfRoot: new Map(),
    rootOfStory: new Map(),
    ideaEffort: new Map(),
    storyRoot: new Map(),
    roots: [],
    reviewedStories: new Set(),
    steps: [],
    removals: new Set(),
  };
  const rootStories = claimStoryRootIds(planning);
  assignIdeasAndOutlines(planning);
  assignRoots(planning, rootStories);
  for (const planned of planning.efforts.values()) planEffortArtifacts(planning, planned);
  planRootRecords(planning);
  planStoryMoves(planning);
  planTaskMoves(planning);
  planReviewMoves(planning);
  planSessions(planning);
  for (const path of planning.removals) planning.steps.push({ op: "remove", path });
  return { efforts: [...planning.efforts.keys()], steps: planning.steps };
}
