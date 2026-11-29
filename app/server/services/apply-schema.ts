import { z } from "zod";
import type { Issue } from "../schemas.js";
import { formatZodError } from "../schemas.js";
import { SLUG_RE } from "./slug.js";

// The declarative `apply` doc describes one work root under an existing
// Effort, or one existing Story inside an Effort, in one nested document.
// Every nest uses `children:` with an explicit `kind` on each entry. Root
// nodes omit `kind` — the form key (`root` / `story`) implies it. `partOf` is
// inferred from the enclosing container and `stackedOn` from a `kind: story`
// nested under another Story. Every node carries a mandatory author-chosen
// kebab `id` so re-apply is stable across retitles.

// Ids must be slug-safe: the same shape `slugify()` produces (see `SLUG_RE` in
// slug.ts), so auto-slugs and author-chosen ids stay aligned.
const idField = z
  .string()
  .regex(
    SLUG_RE,
    "id must be kebab-case (lowercase letters and digits, single hyphens, no leading/trailing hyphen)",
  );
const titleField = z.string().min(1, "title is required");
const descriptionField = z.string().optional();

const taskChildNode = z
  .object({
    kind: z.literal("task"),
    id: idField,
    title: titleField,
    description: descriptionField,
  })
  .strict();

export type TaskNode = z.infer<typeof taskChildNode>;

// A story may nest tasks and stacked stories to any depth, so its node is
// recursive; the explicit interface pins the type for `z.lazy`.
export interface StoryNode {
  kind: "story";
  id: string;
  title: string;
  description?: string;
  children?: Array<TaskNode | StoryNode>;
}

// Entry under a Story's `children:` — task or nested (stacked) story.
const storyNestEntryNode: z.ZodType<TaskNode | StoryNode> = z.lazy(() =>
  z.discriminatedUnion("kind", [taskChildNode, storyNode]),
);

const storyNode: z.ZodType<StoryNode> & z.core.$ZodTypeDiscriminable<"kind"> = z.lazy(() =>
  z
    .object({
      kind: z.literal("story"),
      id: idField,
      title: titleField,
      description: descriptionField,
      children: z.array(storyNestEntryNode).optional(),
    })
    .strict(),
);

// Single dispatch for Story `children:` (task | nested story). RootStoryNode
// children are task-only, so the story visitor is a no-op there.
function forEachStoryChild(
  children: Array<TaskNode | StoryNode> | undefined,
  visit: {
    task: (task: TaskNode, index: number) => void;
    story: (story: StoryNode, index: number) => void;
  },
): void {
  (children ?? []).forEach((child, index) => {
    if (child.kind === "task") visit.task(child, index);
    else visit.story(child, index);
  });
}

// A story-rooted doc reconciles only the story's own subtree (the story plus
// its tasks). Stacked children live under the *container* (`partOf` the work
// root, not the story), so they are outside a story's subtree and cannot be
// declared here — hence children may only be `kind: task`.
const rootStoryNode = z
  .object({
    id: idField,
    title: titleField,
    description: descriptionField,
    children: z.array(taskChildNode).optional(),
  })
  .strict();

export type RootStoryNode = z.infer<typeof rootStoryNode>;

// Effort form reconciles one work root. The root has no title in the doc —
// its id is the title.
const effortRootNode = z
  .object({
    id: idField,
    children: z.array(storyNode).optional(),
  })
  .strict();

export type EffortRootNode = z.infer<typeof effortRootNode>;

// The doc is rooted at a work root in an existing Effort (`project` +
// `effort` + `root`) or at an existing Story inside an Effort (`project` +
// `story`). The declared root is upserted and pruned within its own subtree;
// any enclosing parent (named by id) is a reference that must already exist
// and is never upserted or pruned. The effort form's work root is created
// when its id is new, and its merge settings are copied from the Effort
// rather than restated in the doc. Forms are told apart by which root key the
// doc holds (see `parseApplyDoc`).
const storyApplyDoc = z
  .object({
    project: idField,
    story: rootStoryNode,
  })
  .strict();
const effortApplyDoc = z
  .object({
    project: idField,
    effort: idField,
    root: effortRootNode,
  })
  .strict();

export type StoryApplyDoc = z.infer<typeof storyApplyDoc>;
export type EffortApplyDoc = z.infer<typeof effortApplyDoc>;
export type ApplyDoc = StoryApplyDoc | EffortApplyDoc;

/** The effort-form apply doc: string `project`, string `effort`, object `root`. */
export const EFFORT_APPLY_DOC_SHAPE = "project + effort + root";

export function missingEffortApplyError(effortId: string): string {
  return `effort "${effortId}" does not exist; effort-form apply doc is ${EFFORT_APPLY_DOC_SHAPE}`;
}

/** Refusal for a story-form target that is not an existing Story in a work root. */
export function storyNotInEffortError(storyId: string): string {
  return `"${storyId}" is not a Story inside an Effort; new work goes in an effort-form apply doc (${EFFORT_APPLY_DOC_SHAPE})`;
}

const UNKNOWN_FORM_ERROR = `apply doc must be the effort form (${EFFORT_APPLY_DOC_SHAPE}) or the story form for a Story inside an Effort (project + story)`;

export function isStoryDoc(doc: ApplyDoc): doc is StoryApplyDoc {
  return "story" in doc;
}

// The doc-owned subset of each Issue kind (the fields `apply` is allowed to
// write), derived from the canonical `Issue` union so it can never drift from
// the stored schema. `apply` never touches runtime/progress fields.
type DocKeys = "id" | "kind" | "title" | "partOf" | "stackedOn";
type DocIssue = Extract<Issue, { kind: "story" | "task" }>;
export type DesiredIssue = DocIssue extends infer T
  ? T extends DocIssue
    ? Pick<T, Extract<keyof T, DocKeys>> & { description?: string; order?: number }
    : never
  : never;

export type ApplyParseResult =
  | { ok: true; doc: ApplyDoc }
  | { ok: false; message: string };

function collectIds(doc: ApplyDoc): string[] {
  const ids: string[] = [];
  const visitStory = (story: StoryNode | RootStoryNode): void => {
    ids.push(story.id);
    forEachStoryChild(story.children, {
      task: (task) => ids.push(task.id),
      story: (nested) => visitStory(nested),
    });
  };
  if (isStoryDoc(doc)) {
    visitStory(doc.story);
    return ids;
  }
  ids.push(doc.root.id);
  for (const story of doc.root.children ?? []) visitStory(story);
  return ids;
}

function firstDuplicate(ids: string[]): string | undefined {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) return id;
    seen.add(id);
  }
  return undefined;
}

// Parse + validate an already-decoded (e.g. from YAML) doc value: shape, kebab
// ids, and cross-doc id uniqueness. Returns a clear message instead of throwing
// so callers can surface it verbatim. The form is picked by root key before
// parsing so validation errors point at the intended form rather than a noisy
// union aggregate.
export function parseApplyDoc(raw: unknown): ApplyParseResult {
  const keyed = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const schema =
    "story" in keyed
      ? storyApplyDoc
      : "effort" in keyed || "root" in keyed
        ? effortApplyDoc
        : undefined;
  if (!schema) return { ok: false, message: UNKNOWN_FORM_ERROR };
  const result = schema.safeParse(raw);
  if (!result.success) {
    return { ok: false, message: formatZodError(result.error, "invalid apply doc") };
  }
  const duplicate = firstDuplicate(collectIds(result.data));
  if (duplicate) {
    return { ok: false, message: `duplicate id "${duplicate}"` };
  }
  return { ok: true, doc: result.data };
}

// Flattening infers `kind` from each `children:` entry's `kind` (or the root
// form key), `partOf` from the enclosing container, and `stackedOn` from a
// `kind: story` nested under another Story. Task and stacked-story `order`
// groups under a Story stay separate — YAML interleaving does not create one
// shared sequence.
function emitStory(
  desired: DesiredIssue[],
  story: StoryNode | RootStoryNode,
  parentId: string,
  stackedOn: string | undefined,
  order?: number,
): void {
  desired.push({
    id: story.id,
    kind: "story",
    title: story.title,
    partOf: parentId,
    ...(order !== undefined ? { order } : {}),
    ...(stackedOn ? { stackedOn } : {}),
    ...(story.description !== undefined
      ? { description: story.description }
      : {}),
  });
  let taskOrder = 0;
  let stackedOrder = 0;
  forEachStoryChild(story.children, {
    task: (task) => {
      desired.push({
        id: task.id,
        kind: "task",
        title: task.title,
        partOf: story.id,
        order: taskOrder++,
        ...(task.description !== undefined
          ? { description: task.description }
          : {}),
      });
    },
    // A stacked story lives in the same work root as its fork point; only
    // its `stackedOn` reflects the nesting under this story. A
    // `RootStoryNode` (story-rooted doc) only allows `kind: task` children,
    // so this branch is unreachable there.
    story: (nested) => {
      emitStory(desired, nested, parentId, story.id, stackedOrder++);
    },
  });
}

// The work root itself is not a desired issue: apply mints it from the
// Effort and keeps its stamped merge settings. Stories hang off its id.
export function flattenEffortDoc(doc: EffortApplyDoc): DesiredIssue[] {
  const desired: DesiredIssue[] = [];
  (doc.root.children ?? []).forEach((story, index) => {
    emitStory(desired, story, doc.root.id, undefined, index);
  });
  return desired;
}

// A story-form doc names no container, so `rootId` is the Story's on-disk
// work root. `stackedOn` is omitted and preserved from disk by `apply` (a
// story doc never moves its fork point).
export function flattenStoryDoc(doc: StoryApplyDoc, rootId: string): DesiredIssue[] {
  const desired: DesiredIssue[] = [];
  emitStory(desired, doc.story, rootId, undefined);
  return desired;
}
