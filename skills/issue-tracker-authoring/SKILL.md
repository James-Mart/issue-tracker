---
name: issue-tracker-authoring
disable-model-invocation: true
description: >-
  Author an issue-tracker plan tree compressed to shape, seams, dependencies,
  and contracts as one nested YAML doc and `apply` it (or `issue story append`
  Tasks onto an existing Story).
---

# Issue Tracker — Author a Plan Tree

Authoring the tracker is producing a **plan artifact**, so it is permitted in
**Plan mode** (the tree is the plan). The tree is the **design of record** — it
replaces any prior plan doc and stands alone. Companion material belongs
**with the issue that uses it** (prose in `description.md`, or opaque files as
attachments — [SPEC.md § Attachments](../../SPEC.md#attachments)). Do not
hand-edit `issue.json`. Glossary and apply-doc shape: [SPEC.md](../../SPEC.md).
Work the resulting tree with `issue-tracker-work`. **Read**
`/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-work/SKILL.md`
and follow it.
**Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-cli.md`.

**Read**
`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-plan-body.md`
and follow it.

Localize prose to the tier where it belongs. Put each unit's prose on that
unit, and leave the enumeration of children to the child list
([SPEC.md](../../SPEC.md#parent-prose-must-not-restate-descendant-lists)).

## Author declaratively: one YAML doc, then `apply`

Write the **whole work root as a single nested YAML doc** and `apply` it — do
not build it up with imperative `issue <kind> add` calls and hand-threaded ids.

```bash
issue apply plan.yaml
```

Doc format and field seam: [SPEC.md § `apply` doc format](../../SPEC.md#apply-doc-format).

- **Two forms.** An **effort form** (`project: <id>` string + `effort: <id>`
  string + `root:` object) upserts one work root and its Stories and Tasks
  into an Effort that already exists; a missing Effort is refused, and the
  error names the shape `project + effort + root`. A **story form**
  (`project: <id>` string + `story:` object) reconciles one existing Story
  inside an Effort and its `kind: task` children; any other target is
  refused with an error naming the effort-form shape. `issue story append`
  takes a story-form doc and adds Tasks without pruning.
- **Structure: `children:` + `kind` only.** Every nest uses `children:`; every
  entry declares `kind`. Allow-lists: work root → `story`; Story →
  `task | story`. Under a Story, `kind: story` is a stacked Story
  (`stackedOn` that Story; `partOf` the same work root as the fork point).
  Root nodes omit `kind` (form key implies it). `partOf` and `stackedOn` are
  inferred from nesting, never written by hand.
- **Ids are author-chosen and stable.** Every node carries a required kebab `id`
  you pick (unique, slug-safe, title-independent). Because you choose them up
  front you can author `issue:<id>` cross-links before anything exists — no
  create-order dependency, no id capture.
- **Dependencies are stacks.** Containment (`partOf`) and the fork point
  (`stackedOn`) come from nesting; there is no other cross-reference. Model
  dependencies between Stories as **stacks** (`stackedOn`). When a unit needs
  code from two parallel Stories at once (fan-in that a single fork point
  can't express), linearize it as a stack: stack one of those Stories on the
  other, then the dependent unit on top
  ([SPEC.md § Fan-in](../../SPEC.md#fan-in-why-a-multi-parent-dependency-becomes-a-stack)).
- **Re-apply as the plan evolves.** `apply` is an idempotent upsert within
  the declared root: nodes you add appear and unchanged nodes are untouched.
  Dropping a node from the doc deletes it only with `--allow-deletions`;
  without the flag `apply` refuses and lists what it would delete. Pass the
  flag only when you mean to remove those issues — to add Tasks to a Story,
  use `issue story append`. A done or committed Task is never pruned. It is
  atomic (a doc that would break integrity changes nothing) and preserves
  runtime/progress fields and attachment bytes, so re-applying an edited doc
  mid-implementation is safe
  ([SPEC.md § Declarative/imperative field seam](../../SPEC.md#declarativeimperative-field-seam)).
  Re-`apply` the doc for plan-owned changes; do not patch plan-owned fields
  incrementally with `issue <kind> add` or kind `set`. Reconciling a newer
  outline version into a work root edits in place instead (see
  [Covered outline version](#covered-outline-version-coversoutlineversion)).
- **Story scope.** A story-form doc owns only its own tasks (`kind: story`
  children are refused there — stacked Stories belong to the work root's
  effort-form scope) and preserves the story's fork point.

## Work root grain

A decomposition lands exactly **one** work root in the Effort; its id is its
title and it has no description. Sibling unstacked Stories and stacks all
live in that root. A reconciliation mints no root: it edits the open roots in
place and appends Tasks to their open Stories (see
[Covered outline version](#covered-outline-version-coversoutlineversion)).
Decompose, and Redecompose once every earlier root is merged or archived,
create the new root empty when they start, and the decomposer shapes and
fills it.

## Task footprint

- Anything introduced purely to make an intermediate Task verifiable —
  placeholder specs, fixtures, stubs, temporary wiring — must name the Task
  that removes it.
- A Task that mutates state outside the repository (`/etc` entries, `sudo`,
  global installs, machine-wide config) must justify in its prose why no
  design avoids the mutation.

## Prior-content consistency

When a Task Change updates content, you must update every place that still
describes or depends on the prior version of that content so it stays
consistent with the new version.

## Merge-policy delivery prose

Phrase delivery and merge language in issue prose according to the Story's
effective `mergePolicy` ([SPEC.md § Project merge policy](../../SPEC.md#project-merge-policy);
read with `issue story get <storyId> mergePolicy`):

- **`manual`** — a finished Story stops with local commits; a human pushes the
  Story branch and opens and merges the PR later. Do not say the work merges to
  trunk.
- **`merge`** — no pull request exists at Story finish. Do not write "in the
  PR" or other pull-request-assuming language; phrase in terms of merging or
  delivery (e.g. "merge to trunk", "land the Story").
- **`fast-forward`** — integrate with ff-only onto the derived mergeBase. Do
  not write pull-request-assuming language. Do not describe a merge commit.

## Merge-base override

A work root takes the Effort's `mergeBase` and `mergePolicy` when it is
created. To build on a different non-trunk branch afterwards, set it on the
work root (imperative only — not in the YAML doc):

`issue root set <rootId> mergeBase <branch>`

Every unstacked Story in the root inherits that base; a Story cannot set its
own merge base or merge policy. Stacked Stories always derive from the parent
Story's branch. Derived `mergeBase` (`issue story get … mergeBase`) already
reflects the override. Rules:
[SPEC.md § The stacked-PR merge model](../../SPEC.md#the-stacked-pr-merge-model).

## Covered outline version (coversOutlineVersion)

A work root decomposed from an Effort's outline covers one outline version.
When the decompose prompt names From, the root covers the diff from that
version through Version, and the stamp below is still Version. Each Story
describes the slice of the outline it implements and links to the outline
sections it builds on instead of quoting them, naming the section in the link
text: `[<section heading>](issue:<effortId>)`.

`apply` and `issue story append` stamp each Story and Task they create with
`coversOutlineVersion` at the Effort's latest outline version. When that is
not Version, set Version on each created id (imperative only — not in the
YAML doc):

`issue <kind> set <id> coversOutlineVersion <n>`

A work root carries no stamp. The stamp is metadata; prose never restates the
version. Rules: [SPEC.md § Relationships](../../SPEC.md#relationships).

A Story is open while `issue story get <id> merged` is `false`. A Task is
open while `issue task get <id> status` is not `done`.

A Story whose `issue story get <id> locked` prints `true` takes no new
Tasks; `apply` and `issue story append` refuse them. Its new work goes in a
new Story in the same work root.

### Reconciler

The reconciler rewrites each open Story description in scope so it matches
Version. Scope is every Story in the root, or that Story when the prompt
names a Story. It creates no Stories or Tasks.

- Set each rewritten description with
  `issue story set <id> description --file <path>`, following the linking
  rule above.
- When Version changes a behavior that a `done` Task on the Story
  describes, state the new behavior in the Story description. Story review
  judges that Task's code against the Story description on that point.
- Stamp Version on each Story this run rewrote and on that Story's open
  Tasks: `issue <kind> set <id> coversOutlineVersion <n>`. Stamp the
  prompt's Version, including when the outline's latest version is newer.

### Decomposer update

The decomposer in update mode places new Stories and Tasks under one open
work root, rewrites the open Tasks the outline change alters, and leaves
every existing Story description as it is.

- Stamp Version on each Story and Task this run created and each Task it
  rewrote: `issue <kind> set <id> coversOutlineVersion <n>`. Other existing
  issues keep their stamps; the reconciler run that follows stamps the
  issues it rewrites.

### Decomposer derive

The save or Approve stamps the shaped Stories of a derived work root, and
copies keep their own stamps. Stamp each Task this run created to match its
Story:

- With Version: `issue task set <id> coversOutlineVersion <n>`.
- With no Version: `issue task set <id> coversOutlineVersion --clear`.

## Tasks with no diff (noDiff)

Some Tasks' work produces no source-controlled diff: tracker-state edits,
measurements later Tasks depend on, human-only operations, end-to-end proofs.
Such a Task states its outcome and any result later Tasks need, like any other
Task. Set the flag after the Task lands (imperative only — not in the YAML
doc):

- New work root: after successful `apply`
- Appended Tasks: after successful `issue story append`, on each created Task
  id

`issue task set <taskId> noDiff true`

`apply` and `issue story append` never write `noDiff`; they preserve an
existing value. Rules:
[SPEC.md § Derived terms](../../SPEC.md#derived-terms).

## Promoted mockup artifacts

A decomposer on an Effort attaches captures in its post-apply step.

When a procedure names this section, **Read**
`/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan/references/migrate.md`
and follow **Chosen PNG archives**.

## Completeness pass

Before done:

- **Plan body** — rules in
  `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-plan-body.md`
  hold across the tree.
- Companion material follows [SPEC.md § Attachments](../../SPEC.md#attachments).
- **One root** — the plan is one work root, with fan-in linearized as stacks
  (see [Work root grain](#work-root-grain) and
  [Author declaratively](#author-declaratively-one-yaml-doc-then-apply)).
- **Parent/child prose boundaries** — follow the localize guidance above
  ([SPEC.md](../../SPEC.md#parent-prose-must-not-restate-descendant-lists)):
  no Story restates its children's per-unit list.
- Every piece of verifiable scaffolding names the Task that removes it (see
  [Task footprint](#task-footprint)).
- Every Task that mutates state outside the repository justifies in its prose
  why no design avoids the mutation (see [Task footprint](#task-footprint)).
- Every Task Change that updates content also updates every place that still
  describes or depends on the prior version (see
  [Prior-content consistency](#prior-content-consistency)).
- Delivery/merge phrasing matches the Story's effective `mergePolicy` (see
  [Merge-policy delivery prose](#merge-policy-delivery-prose)).
- Non-trunk bases come from the Effort at mint, or from imperative
  `mergeBase` on the work root after `apply` (see
  [Merge-base override](#merge-base-override)) — never invent a base in YAML
  or Task prose for the git agent.
- Every created Story and Task covers Version (`coversOutlineVersion`), and
  reconciler and decomposer update follow
  [Covered outline version](#covered-outline-version-coversoutlineversion).
  Each Story links to the outline sections it builds on.
- Every Task with no diff uses imperative `noDiff` after `apply` or
  `issue story append` (see
  [Tasks with no diff (noDiff)](#tasks-with-no-diff-nodiff)) — never put the
  flag in the YAML doc.
- Outside decompose, chosen mockup directions follow
  **Promoted mockup artifacts** after `apply` — not in the YAML doc.
