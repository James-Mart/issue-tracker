# issue-tracker: glossary + design rationale

This is the canonical glossary for the issue-tracker plugin, referenced by both
skills. It defines every term the code, docs, and UI use, and explains the
design decisions that make the model correct-by-construction. Read it before
authoring issues or changing tracker code.

The tracker models work as a tree of **Project > Effort > work root > Story >
Task** nodes that maps onto git stacked PRs. An **Effort** carries one piece of
work from its idea text through a versioned outline to the work roots that
deliver it. A directory per
issue on disk is the sole source of truth; a validated service layer
(`issues.ts` + sibling writers such as `attachments.ts`) is the only sanctioned
writer; all state that could drift is derived, never stored.

## Glossary

### Kinds

#### Kinds vs git vocabulary

Kind names are **Story** and **Task**. A Story is planned as one git branch +
PR; a Task as an ordered series of git commits. Git fact field names
(`branchName`, `commits`, `mergeBase`, …) and git-subagent modes
(`start-branch`, `record-commit`, `finish-branch`) stay **git-shaped** —
they are not renamed to match kinds.

Every issue has a `kind`, one of:

- **Project** — the top-level container that groups related Efforts.
  Purely organizational: it carries **no status**
  (derived or stored) and none of the model or needs-attention fields — a
  `title`, a `description.md` overview, an optional `workspace` (the absolute
  path to the local git checkout this Project covers; repo-touching agents run
  there — see [workspace](#project-workspace)), a `trunk` git ref (default for
  derived `mergeBase` when no `mergeBaseOverride` applies; defaults `main` —
  see [Project trunk](#project-trunk)), and an optional closed `labels` catalog
  (see [Project labels](#project-labels)). Has no `partOf`.
- **Effort** — one piece of work under a Project, from capture to delivery.
  Stored as `effort.json` (see [On-disk layout](#on-disk-layout)): `title`,
  `partOf` (its Project, required), `archived`, optional `labels` from the
  Project catalog (see [Project labels](#project-labels)), optional
  `stakeholder` model pin, optional `novelty` and `blastRadius` (each `low`
  or `high`; the Effort's scores on the `plan` matrix; no UI renders them),
  `needsAttention`, and the plan settings —
  `decompositionGate`, `executionGate`, `codeApprovalRequired`, `outOfBand`,
  `mergeBase`, and `mergePolicy` — plus the system-written `planQueuedAt`,
  `concludedAt`, `placementChain`, and `workRootCount`. Its idea text and
  idea files are what
  agents and humans mine into work; its outline is a versioned feature
  description (each saved body whose text differs from the latest creates the
  next integer version, starting at 1, and every prior body is kept). Its
  notes are the human's freeform Markdown, stored as `notes.md` beside
  `effort.json` (absent reads as empty); no agent reads them. An
  Effort is the seed for `issue-tracker-plan` and `issue-tracker-auto-plan`; a
  planner session on an Effort also runs `issue-tracker-plan` to amend its
  outline or to grill a new planning session from a brief. Re-shaping an
  existing tree uses `issue-tracker-plan-polish`; authoring a tree directly
  uses `issue-tracker-authoring`. `stakeholder` picks who holds the stakeholder
  seat (see [Roles](#roles)): a model pin means an agent holds it; unset means
  the product owner takes the seat personally and drives the grill. Its
  children are work roots. CLI: `issue effort` (`add`, `view`, `get`, `set`,
  `conclude`, `delete`, `idea …`, `outline …`).
- **Story** — a unit of work that contains Tasks. Is `partOf` exactly one
  **work root** (required). Carries `branchName`, `stackedOn`,
  `prUrl`, `merged`, `review`, `reviewedTasks` (Task ids the review covered),
  an optional informational `retro` record
  (`in-progress` while mining, `done` once retro posts its terminal comment;
  no workflow branches on it), and optional `labels`
  assignments from
  the containing Project catalog (see [Project labels](#project-labels)).
  A Story that applying a proposal copied from a source work root stores
  `copiedFrom`, the id of the Story it was copied from (see
  [Shape proposals](#shape-proposals)).
  Status and derived `mergeBase` are never stored. A Story cannot set a merge
  base or merge policy; it inherits both from its work root (see
  [stacked-PR merge model](#the-stacked-pr-merge-model)).
- **Task** — an atomic, story-point-sized unit under a Story. Each Task is a
  **small but standalone cross-section** of the work: after it lands on the
  Story tip, the package must still **build**, and the Task stays a
  **testable** cut of one capability (not a horizontal layer such as
  types-only, wire-up-later, or a half-migration that does not compile).
  Anyone looking for warnings scans the output of each compile the
  implementor already ran for compiler warnings. The implementor judges
  that scan. **Read**
  `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-implementor-implement.md`
  and follow the compiler-warning scan in its self-check.

  Before code review and again before the record commit, the implementor
  applies the committed-tests rule: **Read**
  `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-implementor-committed-tests.md`
  and follow it.

  The only kind with a
  **stored** `status` (`todo` / `in-progress` / `done`), an optional
  `model` pin, `commits` (ordered oldest-first full shas;
  empty until a commit is recorded, and empty for a `noDiff` Task), and an optional `noDiff` flag (set via kind
  [`set`](#kind-scoped-get--set) when the implementor deliberately lands no
  source-controlled file changes).
- **Work root** (kind `root`) — the lean Effort child that holds Stories, so a
  Story stack has a single work root. Always the two words **work root** in UI
  copy; `root` stays only where it is already the CLI noun or an identifier.
  Its id is its title, and it has no
  description, `blockedBy`, comments, or attachments. In the graph it is
  `partOf` its Effort's Project and carries `effort`, its Effort's id. It
  stores an optional `mergeBase` (`mergeBaseOverride` in the graph) and
  `mergePolicy`, both stamped from the Effort when the root is minted
  (effort-form `apply`, or `createWorkRoot(effortId, { id })`, which returns
  `{ id, mergeBase, mergePolicy }`), plus `releasedAt`, the work-queue fields,
  `needsAttention`, `archived`, and its sibling `order` (its own per-Project
  group). It holds the implementing queue slot. Derived `merged` is true once
  it holds a Story and every Story it holds is merged; derived `rootStatus`
  rolls up its Stories (see [Derived state](#derived-state)). Kind-scoped
  `add` does not create one. [Decompose and Redecompose](#decompose-and-placement)
  create it empty when they start, [derive](#derive) mints it from another
  work root, and effort-form `apply` mints the root a tree names. `title` and
  `partOf` are fixed.

  A work root that Decompose, Redecompose, or derive creates stores
  `createdByDecomposition` (`true`), the record that its decomposition
  created it, until [release](#plan-release) clears that record. A work root
  that derive mints also stores `source`, the id of the work root it was
  derived from, written once at derive and never changed. Its `mergeBase`
  and `mergePolicy` are copied from that source as stored, not stamped from
  the Effort. Applying a proposal that carries `leftOut` stores that prose
  on the work root; without it, the proposal carries the whole change (see
  [Shape proposals](#shape-proposals)).

  The tracker assigns the id of a work root Decompose, Redecompose, or derive
  creates:
  `<effortId>-<X>-<Y>`, e.g. `delivery-work-roots-2-opus`. X is the work
  root's number in its Effort. The Effort stores `workRootCount`, a count of
  every work root it has had, archived and deleted ones included, and X is
  the next number, so a number is never used twice. An Effort that already
  holds work roots starts that count at how many it holds, and a number whose
  id is already taken in the store is skipped. Y is the model family of the
  base model of the primary decomposer pin (`decomposerModels().primary`).
  The pin service supplies that base model (`pinBaseModel`): a retired
  built-in is read through its successor, and a stored legacy catalog id,
  which is not a pin, is read as that id. The family is the first
  hyphen-separated word of that id, or the second word when the id starts
  with `claude`. A settings pin on `claude-opus-5-5` gives `opus` whatever
  the pin is called, and `gemini-4-neon` gives `gemini`. A work root that
  already exists keeps its id, and the work root of a pull request review
  Effort keeps its `pr-<number>` id.

  A work root whose shaping model is not known when it is created is named
  `<effortId>-<X>`, with no family: the work root of a decomposition or a
  [derive](#derive) that asks for a
  [second proposal](#decompose-and-placement), which either decomposer may
  end up shaping. [Approve](#shape-proposals) renames it to
  `<effortId>-<X>-<Y>`, where Y is the model family of the decomposer whose
  proposal it applies. A work root discarded before Approve keeps the
  unsuffixed id.

### Relationships

Four relationships, each with a distinct, non-overlapping role:

- **partOf** — *containment*: the node this one belongs to. A Task is `partOf`
  a Story; a Story is `partOf` a work root; a work root or an Effort is
  `partOf` a Project. It points exactly one tier up and builds the tree.
  Projects have none.
- **effort** — a work root's Effort id. Fixed at mint.
- **stackedOn** — *the single git fork point* of a Story: which one Story it
  forks from. Story-only, always singular, and strictly within one work root.
  Absent means unstacked — derived `mergeBase` follows
  [stacked-PR merge model](#the-stacked-pr-merge-model) (the work root's
  override or Project **trunk**). It is the **sole** inter-Story edge, so
  within a work root the Stories form a forest of independent stacks — a
  tree, never a DAG, with no internal merge gate.
- **coversOutlineVersion** — *Effort outline version*: an optional positive
  integer on Stories and Tasks: the Effort outline version the item was
  authored or last reconciled against. A work root stores none. Effort-form
  `apply` and `issue story append` stamp each Story and Task they create at
  the Effort's latest outline version (left unset while the Effort has no
  outline) and preserve it on existing items; neither reads it from YAML. The
  reconciler restamps with kind [`set`](#kind-scoped-get--set). Derived
  **`behind`** is separate (see [Derived state](#derived-state)).

#### Fan-in (why a multi-parent dependency becomes a stack)

The one thing a single `stackedOn` fork point cannot express is a unit that needs
code from **two** parallel Stories at once (the classic diamond: Stories A and
B both fork the Project trunk, worked in parallel, and C needs both). Rather than
reintroduce a Story-level multi-parent edge — which would force a merge gate
*inside* a work root and break the "one work root run = one clean,
bottom-up-mergeable stack of PRs" property — authoring linearizes it: B stacks
on A, and C stacks on B. The tradeoff is deliberate: A and B give up their
parallelism, while the plan stays one work root.

#### The stacked-PR merge model

Every Story has a derived **`mergeBase`**: the git ref that `start-branch`
checks out from and that `finish-branch` targets for merge. It is
resolved on read — never stored on disk, never written by cascades. Call
sites use `issue story get <storyId> mergeBase`.

An optional stored **`mergeBaseOverride`** on a **work root** redirects
unstacked resolution of its Stories away from `project.trunk`. The CLI setter
is named `mergeBase` and writes that stored key (same alias pattern as other
imperative sets):

```
issue root set <rootId> mergeBase <branch>
```

`issue story get <storyId> mergeBase` stays the **derived** value (override
already layered in). Unstacked Stories inherit the work root's base and
cannot carry their own override (keeps one base per work root). `apply`
never reads or writes `mergeBaseOverride`.

**One operation.** Every PATCH or CLI write of a work root's merge-base
override or merge-policy override calls
`setRootMergeSettings(id, { mergeBase?: string | null, mergePolicy?: MergePolicy | "inherit" }, { mode: "human" | "system-revert" })`
(`app/server/services/root-merge-settings.ts`). Null or `""` `mergeBase`
clears `mergeBaseOverride` so the root inherits Project trunk. `"inherit"`
clears the stored merge-policy override. PATCH
`/api/issues/:id` and `issue root set <id> mergeBase|mergePolicy` call
it in `human` mode (`mergePolicy inherit`, or `--clear` on either field,
clears that override). `system-revert` bypasses the lock and nothing else.

**Eligibility.** Only a work root. A Story is refused on every caller:
`mergeBase can only be set on a work root` when the write includes merge
base, and `mergePolicy can only be set on a work root` when it includes only
merge policy.

**Lock.** In `human` mode the write is refused while any Story in the work
root (stacked Stories included) has an open pull request or is merged.
A pull request GitHub has closed is not open: reconcile's closed-pull-request
attention (`Closed pull request <url>`) is that signal, so the lock lifts
when that attention is current. The error code is `merge-settings-locked`
and its message is the same `reason` the derived payload exposes.

**`mergeSettingsLock`.** `derive()` sets this on work root payloads only:
`{ locked: false }` or `{ locked: true, reason: string }`. The reason names
the Story and the way out: `Locked while Story <id> has an open pull request.
Close it to change the base.`, or, for a merged Story, the actual base branch
it merged into (`Locked while Story <id> has already merged into <branch>.`).
When that base cannot be resolved the reason is `already merged` — never the
word `trunk`. `issue root get <id> mergeSettingsLock` prints the object as
JSON; other kinds omit the field.

**Auto-revert.** Each PR sync pass checks every work root whose stored
`mergeBaseOverride` names a different branch from the
Project trunk. Remote-tracking prefixes (`origin/` and `refs/remotes/origin/`)
are stripped before that comparison and before the GitHub query, the same way
reconcile reads `baseRefName`. The pass asks GitHub for a merged pull request
with that override branch as head and the Project trunk as base. When one
exists, the pass calls `setRootMergeSettings` in `system-revert` mode with
`mergeBase: null`. The lock does not apply, so the clear lands while a pull
request is open. The stored merge-policy override is not changed. The
derived `mergeBase` of each of that root's unstacked Stories then resolves to
the Project trunk. If the GitHub read fails, every override stays and the
pass reports the failure the same way it reports any other sync failure.

**Auto-delete.** This revert assumes the repository deletes a branch when its
pull request merges. GitHub then retargets dependent pull requests onto the
trunk, so reconcile's head-plus-base match (`branchName` against the derived
`mergeBase`) still finds those pull requests after the override is cleared.
The tracker does not edit pull requests on GitHub and does not set a rebase
flag on revert. A Story that is behind the new trunk is caught up by the
Update from merge base Task at Story review.

- **Resolver** — canonical algorithm (same as `derive()` /
  `issue story get … mergeBase` / `app/server/resolve-merge-base.ts`):
  - no `stackedOn` → the work root's `mergeBaseOverride` if set, else the
    Project's `trunk` (defaults `main`)
  - stacked on a merged parent → `resolve(parent)` (walk the parent's stack)
  - else parent's `branchName` when set; else unset
- **No cascades.** Changing a parent's `branchName`, `merged`, or
  `mergeBaseOverride` does not write child `mergeBase` keys; the next read
  sees the new topology. After a parent lands (`merged` → `true`), children
  typically resolve to the parent's resolved base (override or Project trunk,
  or further up the stack). Open GitHub PRs are retargeted by GitHub itself;
  the tracker does not run PR-base CLI — see
  [Project merge policy](#project-merge-policy).
- **Rename guard**: once a Story has a `branchName` and any child is stacked
  on it, a real `branchName` rename is refused (same-value no-op still
  allowed), even though tracker metadata would otherwise re-derive. That keeps
  git branch identity stable for stacked children.

A stack still lands bottom-up: finish the parent first, then each child.
Consequently **each Story must be independently mergeable** into its
`mergeBase` — merging it must leave that base building and self-consistent.
Only Stories merge; Tasks are internal steps that ship together as their
Story's single PR, so an individual Task need not be *shippable* alone but
the Story as a whole must be. A Task *must* still leave the Story tip
**buildable and testable** — see [Task](#kinds). Never split one cohesive
change across separate Stories such that merging one would leave the base
broken (for example a schema change in one Story and the code that consumes
it in another): keep it in one Story as multiple Tasks.

Under the `manual` [merge policy](#project-merge-policy), each
finished Story is planned as a PR against its derived `mergeBase` (after
parent merge, usually the Project trunk or an explicit override). The local
`merge` and `fast-forward` policies integrate each finished Story directly into
that same derived `mergeBase` with no PR, so a stack still lands bottom-up but
never touches a remote PR.

### Derived terms

These are computed by `derive()` and never written to disk (see
[Derived state](#derived-state)):

- **Stack** — the emergent set of dependent, not-yet-merged Stories under one
  work root, induced solely by
  `stackedOn`: a forest of independent stacks (each a tree), never a
  cross-Story DAG.
- **blocked** — whether an issue is waiting on a dependency (per-kind rules in
  [Derived state](#derived-state)).
- **Story status** — `not-started` / `in-progress` / `pr-open` / `merged`.
- **Root status** (`rootStatus`) — `todo` / `in-progress` / `done` (rollup of
  a work root's Stories); `done` once it holds a Story and every Story it
  holds is merged, which is also derived `merged`.
- **derived work root** — a work root [derive](#derive) created from another
  work root, its **source**, whose id it stores as `source`. It carries the
  same change as its source, reshaped for review and landing.
- **superseded** — derived on work roots. A work root is superseded while it
  is unarchived and unmerged and an unarchived work root names it as
  `source`; `supersededBy` is that work root. A work root has at most one
  unarchived derived work root, so derived work roots form a chain.
  `activeWorkRoot` is the work root that chain ends on. A second unarchived
  derived work root of one source, and a chain of `source` ids that leads
  back to its start, are [problems](#derived-terms). Also
  `issue root get … superseded`, `supersededBy`, and `activeWorkRoot`. See
  [Superseded work roots](#superseded-work-roots).
- **active** — a work root is active while it is unarchived, unmerged, and
  not superseded. Only the active work root of a chain can be worked.
- **behind** — derived on work roots, Stories, and Tasks. An unmerged Story
  or Task is behind when its `coversOutlineVersion` is unset or older than its
  Effort's latest outline version; nothing is behind while the Effort has no
  outline. A Story is unmerged when stored `merged` is false. A Task is
  unmerged unless its Story is merged. A work root is behind when any open
  Story in it (unmerged and not archived) is behind. Also
  `issue root|story|task get … behind`. Tree chip `behind` when true.
  `issue view` prints `behind: true` when the flag holds.
- **outlineCheckOpen** — derived Story flag: `true` when the Story's
  `commitSyncCheck` is open (`queued`, `checking`, `waiting`, `reconciling`,
  `failed`) or a review submission on that Story has an active outline check
  (`tasking` with `checking`, `waiting`, or `amended: true`, or `done` with
  `amended: true` while its reconciler run is live); otherwise `false`.
  Readable with `issue story get <id> outlineCheckOpen`. Tree chip
  `outlineCheck` when true. `issue story view` prints `outlineCheckOpen: true`
  when it holds. A work root carries derived **`outlineCheckStoryId`**: the id
  of its first Story in sequence order with `outlineCheckOpen: true` (omitted
  when none), readable with `issue root get <id> outlineCheckStoryId`.
- **mergeBase** — tree chip `mergeBase=<ref>` / `mergeBase=(unset)`;
  also `issue story get … mergeBase`. Resolution:
  [stacked-PR merge model](#the-stacked-pr-merge-model). No second name
  (`base`).
- **needs-attention** — an escalation flag (`needsAttention` + `attentionReason`),
  orthogonal to status; an Effort, work root, Story, or Task can carry it
  (a Project cannot).
- **model** — Task-only. The optional pin `model`, and derived `resolvedModel`
  (the pin when set, otherwise the `implement` cell; absent when the Task has
  no pin and lacks a score). Task rows in the Project tree and the Task detail
  header show that stored id in the model badge, omitted when absent. The
  Task detail form shows it read-only. A retired built-in id includes
  `-> <successor>` on the badge, the form, and `issue tree`.
- **review** — a Story-only machine-readable gate (`passed` / `failed` /
  `awaiting-human`). `passed` and `failed` are spec-review verdicts, absent
  until set via kind [`set`](#kind-scoped-get--set). `awaiting-human` is set
  by `issue story request-human` and cleared by `issue story human-done`.
  `issue story report-runtime-failure` and `issue story report-reversal`
  unset it.
  Surfaced in the detail panel when set; omitted from the tree outline. Pair with
  `reviewedTasks` (the Task ids covered) and derived **`reviewCurrent`** (see
  [Derived state](#derived-state)).
- **reviewedTasks** — a Story-only list of Task ids the stored `review` verdict
  covered; defaults `[]`; set via kind [`set`](#kind-scoped-get--set) (same array
  patch surface as `labels`). Never rendered as a tree chip — storage
  for the reviewer.
- **reviewCurrent** — derived Story flag: `true` when `review` is set, every
  Task `partOf` the Story is `done`, and every such Task id is in
  `reviewedTasks`; otherwise `false`. When `review` is set and `reviewCurrent`
  is `false`, tree/detail chips show the verdict plus a **stale** marker.
- **behindMergeBase** — derived Story flag, not stored. Read with
  `issue story get <storyId> behindMergeBase`. Ancestor rule, and the
  story-review append and reopen-cap contract: [Derived state](#derived-state).
- **mergeBaseRef** — derived Story ref, not stored. Read with
  `issue story get <storyId> mergeBaseRef`. Resolution contract: [Derived state](#derived-state).
- **reviewId** — derived Story field, not stored. Read with
  `issue story get <storyId> reviewId`: the id of the review whose `story` is
  this Story. Empty stdout when the Story has no review.
- **worktree** — derived Story checkout. Not on `list()` / `GET /api/issues`.
  `GET /api/projects/:projectId/worktrees` returns
  `{ worktrees: { [storyId]: state } }` for Stories in that Project, and
  `issue story get <storyId> worktree` returns the same state for one Story.
  Field names and the git reads are in [Derived state](#derived-state).
- **noDiff** — a Task-only signal that the implementor intentionally landed no
  source-controlled file changes (`true`; absent until set via kind
  [`set`](#kind-scoped-get--set)). Edits that only touch non-source-controlled
  files (e.g. under the gitignored `issues/` store) still warrant `noDiff`; do
  not read the flag as "nothing was done." Surfaced in the detail panel when
  set; omitted from the tree outline. An empty working tree alone is **not** a
  completion signal.
- **openLinkedThreadRoots** — derived Task field, not stored. Read with
  `issue task get <taskId> openLinkedThreadRoots`. One thread root id per
  line from the review of the Task's Story: threads that are open and linked
  to that Task. Empty stdout when there are none or the Story has no review.
- **archived** — stored visibility flag on Effort / work root / Story / Task
  (never Project). Explicit; **not** auto-derived from Done. Cascade and CLI/UI
  filtering — see [Archived visibility](#archived-visibility).
- **problems** — integrity issues that are surfaced, never silently ignored:
  dependency cycles, dangling `partOf`/`stackedOn` ids, kind
  violations, and malformed/invalid files.

### Shaping and derivation

Vocabulary shared across UI copy, CLI output, and code (together with
**work root** under [Kinds](#kinds), and **derived work root**,
**superseded**, and **active** under [Derived terms](#derived-terms)):

- **derive** — the operation that creates an empty [derived work root](#derived-terms)
  from its Effort's [active](#derived-terms) work root, supersedes that
  source, and starts the decomposer shaping it. See [Derive](#derive).
- **source** — the work root a derived work root was derived from, stored as
  `source` on the derived work root when it is created and never changed.
- **proposal** (shape proposal) — a work root's proposed Stories (titles,
  descriptions, and stack order) with no Tasks, plus, on a derived work root,
  where each copied chain of the source's unfinished Stories is stacked, and
  an optional left-out statement;
  stored in a proposal slot
  (`primary` or `secondary`) until applied or discarded. No Story issues are
  created until the proposal is applied. See [Shape proposals](#shape-proposals).
- **shape gate** — the per-decomposition gate between shaping a proposal and
  filling its Tasks (`on` or `off`, passed at save and not stored on the
  Effort). With the gate off, saving a proposal applies it in the same write
  and the decomposer continues into fill; with the gate on, the proposal waits
  for Approve (the work root is **Shape ready** and raises the shape-gate ask
  on the Effort). See [Shape proposals](#shape-proposals) and
  [Effort lifecycle](#effort-lifecycle).

### Roles

Three distinct roles; the harness never conflates them.

- **product owner** — authors the vision: the one artifact nobody produces
  on their behalf.
- **stakeholder** — consumes the vision, controlling how an idea becomes
  implementable tasks and adjudicating the ambiguities a planner surfaces;
  usually an agent, sometimes the product owner in person.
- **planner** — a third and technical role that reads the code and surfaces
  an idea's ambiguities rather than resolving them.

The boundary an agent stakeholder does not cross runs through the source of
the content rather than the typing: drafting a vision doc and writing the
file is clerical, supplying the product judgment inside it is authorship,
and authorship is not in the seat. The vision is read from the seat that
answers, not the seat that asks — a role that puts questions to the
stakeholder does not consult it, while a validator that reports a
tree-versus-intent mismatch and escalates it does, because reporting a
contradiction is not answering in the owner's name.

<a id="cli-invariants"></a>

## CLI invariants

Durable, cross-cutting rules for driving the tracker CLI. Per-command verbs and
flags live in `issue --help` and [CLI surface](#cli-surface); this section is
the shared contract skills and agents point at for invariants that are not
per-command.

- **Act only through the CLI.** Never hand-edit `issue.json` (or other tracker
  files) to change state. The CLI wraps the validated service layer and
  re-validates the whole set on each write.
- **Nonzero exit = refused.** On bad inputs or integrity violations the CLI
  exits nonzero with a message and leaves disk unchanged. Read the message, fix
  the inputs, and retry — do not retry the same invocation blindly. If `list`
  reports `problems`, resolve them first.
- **Issues directory.** Default is the plugin's own `issues/` directory.
  `ISSUES_DIR=/abs/path` overrides it (match the UI/server so the human sees
  changes live). Agents should leave `ISSUES_DIR` unset unless they intend that
  override.
- **`issue` bin.** Prefer `issue <verb> …`. One-time setup: `npm link` in this
  plugin's `app/` directory (`/root/.cursor/plugins/local/issue-tracker/app`).
- **Print after durable write.** Mutating CLI commands must finish all durable
  writes before writing to stdout or stderr. That ordering is what makes a hard
  exit on EPIPE safe when the consumer closes the pipe early.

## CLI surface

Kind-uniform single-issue ops take a bare id and dispatch on the issue's
stored `kind`: `view`, `get`, `comment`, `attach`, `attachments`, `detach`,
`push`, `merge`. `set`, `add`, and `delete` stay kind-scoped — their flag
surface genuinely differs by kind. Multi-kind / board ops stay global.

The kind-scoped spellings `issue <kind> view|get|comment|attach|attachments|detach|push|merge`
remain available as asserting aliases: the CLI kind must equal the issue's
stored `kind` (hard error otherwise).

### Bare-id ops (kind-uniform)

```
issue view|get|comment|attach|attachments|detach|push|merge <id> …
```

| verb | notes |
| --- | --- |
| `view` / `get` / `attach` / `attachments` / `detach` | every kind |
| `comment` | Effort / story / task / review (not project or work root) |
| `push` | story only |
| `merge` | story only |

- **`view`** — `issue view <id>` (pass `--comments` for the comment log).
  With `--comments`, appends a `--- comments ---` section after the
  description: thread roots in append order, each reply indented two spaces
  under its root; every line is
  `{id} [{at}] {author}: {body}` or, when anchored,
  `{id} [{at}] {author} @ {path}:{line} {side} {sha7}: {body}` (a range uses
  `{startLine}-{line}`; a file anchor is `{path} {sha7}` with no line or side;
  append ` (outdated)` after the location when the anchor
  is outdated). `{author}` is `name` when set, else `role`, followed by
  ` ({type})` when the comment has a `type`. On a Story or review, `--comments` also
  appends `--- threads ---`: one line per thread root,
  `{rootId} open|resolved|dismissed`, plus ` question` when the thread is a
  question, plus ` linked={taskId}` when that thread is linked to a Task,
  plus ` included` or ` not included` when that thread is an open review
  thread with no linked Task. A
  converted question is a review thread, so that line omits ` question`. After
  that thread's replies, `--comments` prints
  `  [{at}] {name} converted this question to a review comment`. See
  [`comments.jsonl` message shape](#commentsjsonl-message-shape). Prefer
  `issue get <id> <field>` for a single field. Label lines: see
  [Project labels](#project-labels).
- **`get`** — `issue get <id> <field>`; field rules match kind-scoped
  [get / set](#kind-scoped-get--set).
- **`comment`** — `issue comment <id> --role <role> --body <text>`
  (optional `--name`; optional anchor flags `--path`, `--side`, `--line`,
  optional `--start-line`, `--commit`; optional `--reply-to <commentId>`;
  optional `--include on|off`; optional `--kind question`;
  optional `--edit <commentId>`).
  Appends one message to `comments.jsonl` (the CLI verb is `comment`; the
  on-disk log is `comments.jsonl`); prints the server-stamped `id` on stdout;
  refuses a Project id. A line anchor is `--path`, `--side`, `--line`, and
  `--commit` together, with optional `--start-line`. A file anchor is
  `--path` and `--commit` with `--side`, `--line`, and `--start-line` all
  absent. Either shape accepts `--kind question` on a new review thread root.
  `--reply-to` is mutually exclusive with
  anchor flags. There is no CLI resolve or unresolve. `--include on|off` records `included` or `excluded` on that
  thread without posting a body and prints nothing; it requires `--reply-to`
  and is mutually exclusive with `--body`, `--link-task`, and
  anchor flags. `--kind question` starts a question thread on a new review thread
  root (a root with no `kind` is a review thread) and applies only to that
  new root, not a reply. `--edit` appends a `comment-edit` for that comment
  and is exclusive with anchor flags, `--reply-to`, `--kind`,
  `--link-task`, and `--include`. See [`comments.jsonl` message shape](#commentsjsonl-message-shape)
  and [Service layer](#service-layer).
- **`push`** — `issue push <storyId>`; calls the shared `pushStory` service
  operation (same path as `POST /api/issues/:id/push`) to run plain
  `git push -u origin <branchName>` in the Project workspace (never
  force-pushes) and prints `storyId`, `branchName`, and `pushedCommitCount`.
  Refuses in guest mode (`guest`), refuses non-Stories, merged Stories,
  Stories without a local `branchName`, missing Project workspace, or missing
  `origin` remote with a validation error naming what is missing, refuses a
  Story on a superseded work root with the [superseded refusal](#superseded-work-roots),
  refuses with `push-ancestor-unpushed` (`Push <ancestorStoryId> first`) when
  `pushBlockedByStoryId` is set, and maps non-fast-forward rejections to
  `push-diverged` (instructing local pull or rebase before pushing again);
  other git failures surface as `git-failed`. On success, refreshes recorded
  PR facts when the Story has a `prUrl`. Push failures never set
  `needsAttention`.
- **`merge`** — `issue merge <storyId> [--auto] [--match-head-commit <sha>]`;
  shells out to `gh pr merge --merge` with owner/repo/number from the Story's
  stored `prUrl` and cwd = the Project `workspace`; refuses other kinds and
  Stories with no `prUrl`; refuses with `unpushed-commits` before any `gh`
  call when the Story's `unpushedCommitCount` is above 0, with no override
  flag (see [Project merge policy](#project-merge-policy)); `--auto` maps to
  `gh pr merge --auto`; `--match-head-commit` maps to the flag of the same
  name; surfaces `gh` stderr on failure. After the PR lands, the tracker sets
  `merged` via the
  validated service layer (same path as `issue story set <storyId> merged
  true`); that write carries the stale-sibling cascade and attempts safe
  worktree removal (no `--discard`). An unsafe refusal leaves the checkout
  and does not fail the merge. A locked-worktree refusal is absorbed the
  same way. Other removal failures still fail the caller.
- **`attach` / `attachments` / `detach`** —
  `issue attach <id> <file>` /
  `issue attachments <id>` /
  `issue detach <id> <name>`; `issue project attach <projectId> <file> --replace`
  overwrites in place; `issue attach <itemId> --validation <file>` stores a
  validation capture; see [Attachments](#attachments) and
  [Validation captures](#validation-captures).

### Kind-scoped ops

```
issue <kind> add|get|set|view|delete|comment|attach|attachments|detach|push|merge
```

`<kind>` is one of `project` | `root` | `story` | `task` | `review`. An
Effort has its own `issue effort` namespace (see [Kinds](#kinds)).

| verb | kinds |
| --- | --- |
| `add` | project / story / task / review (a work root is minted by `apply`) |
| `set` / `delete` | every kind |
| `get` / `view` / `attach` / `attachments` / `detach` | every kind (asserting aliases) |
| `comment` | story / task / review (asserting alias) |
| `push` | story (asserting alias) |
| `merge` | story (asserting alias) |

- **`add`** — `issue project add <title>` (no `--part-of`); children take
  `--part-of`. Description: `--description` and/or
  `--file` (use `-` for stdin). Also: `--stacked-on`
  on story. Prints the new id on stdout.
- **`view`** — asserting alias for `issue view <id>`.
- **`delete`** — `issue <kind> delete <id>`; cascades per
  [Deletion policy](#deletion-policy).
- **`comment`** — asserting alias for `issue comment <id> …`.
- **`push`** — asserting alias for `issue push <storyId>`.
- **`merge`** — asserting alias for `issue merge <storyId> …`.
- **`attach` / `attachments` / `detach`** — asserting aliases; see
  [Attachments](#attachments).
- **`model`** (task only) — `issue task model <taskId>` prints the Task's
  resolved model key: its `model` pin when set, otherwise the `implement`
  cell of [`discriminator.json`](#discriminator-store) at (`judgment`,
  `verificationDifficulty`). It reads the Task and the store on every call.
  It exits non-zero and prints the refusal when the Task has no pin and is
  missing either score (the message names the Task and each missing score),
  or when the resolved value is not a runnable pin (the message names the pin,
  the cell when from a cell, and the reason).
- **`derive`** (root only) — `issue root derive <sourceRootId>
  [--shape-gate on|off] [--second-proposal]` creates an empty derived work
  root from its Effort's active work root, supersedes that source, starts
  the decomposer shaping it, and prints the new id. See [Derive](#derive).
- **`proposal`** (root only) — `issue root proposal set <rootId> --slot
  <slot> --file <path> --shape-gate on|off` saves a shape proposal in a slot;
  `issue root proposal view <rootId> [--slot <slot>]` prints slots and their
  states; `issue root proposal approve <rootId> [--slot <slot>]` applies a
  ready proposal and prints the work root's id; `issue root proposal discard
  <rootId>` drops every proposal. See [Shape proposals](#shape-proposals).
- **`append`** (story only) — `issue story append <storyId> <file>`; upserts
  Tasks from a story-form apply doc onto an existing Story without pruning
  omitted Tasks. The Story must belong to a work root in an Effort; any other
  target is refused with an error naming the Effort doc shape. New Tasks are
  stored with it and stamped with `coversOutlineVersion` at the Effort's
  latest outline version. New Tasks land at the tail with `appended: true`; restated
  Tasks upsert in place. Refuses merged Stories, new Tasks on a `locked`
  Story, stacked-Story children, and docs whose `story.id` does not match
  `<storyId>`. Prints created/updated
  ids and echoes the resulting subtree.
- **`update-from-merge-base`** (story only) —
  `issue story update-from-merge-base <storyId>`; appends one predefined
  maintenance Task (no planning round) that merges the ref
  `mergeBaseRef` prints at execution time into the Story branch. Refuses when
  the Story lacks `branchName` or a derived `mergeBase`, when the Story is
  merged, or when a not-done Task titled `Update from merge base` is already
  on the Story. Prints created/updated ids.
- **`sync-from-commits`** (story only) —
  `issue story sync-from-commits <storyId>`; append-only. Lists the
  first-parent commits on `branchName` over the Story's `mergeBaseRef` (local
  refs only, no fetch) in its worktree, oldest first, including merge
  commits. When the commits the Story's Tasks record, in Task order, are
  exactly the oldest commits of that list, appends one `done` Task per
  remaining commit, titled by its subject, with that commit in `commits`,
  `appended: true`, `manual: true`, and `coversOutlineVersion` at the
  Effort's latest outline version. Refuses with `409` when there are no such commits, when a recorded
  commit is no longer on the branch (history rewritten), or when an
  unrecorded commit sits below a recorded one. Refuses with `400` merged or
  `locked` Stories and Stories without `branchName`, a derived `mergeBase`, or
  a readable worktree. Prints created ids. When the Story has an open
  `commitSyncCheck`, the same atomic batch folds the new Tasks and commits
  into that record. Otherwise, when the Story's work root belongs to an
  Effort with a saved outline, the batch records a new `commitSyncCheck` on
  the Story. The server launches the check in its session runtime whether
  sync came from the UI, HTTP API, CLI, or an agent (see
  [Outline check](#outline-check)).
  `GET /api/issues/:id/commit-sync`
  reports `{ state }` — `ready` (with `untracked` commits), `in-sync`,
  `rewritten`, or `interleaved` — and the Story overview toolbar offers an
  icon button that runs the sync, enabled only when `ready`.
- **`request-human`** (story only) —
  `issue story request-human <storyId> --file <path|->` posts a thread-root
  comment (`role` `story-review`, `type` `human-request`) whose body is the
  request, and sets `review` to `awaiting-human`. The body is a Markdown
  bullet list (`-`, `*`, or `+`). Each item starts with exactly one of
  ``Secret `KEY`:``, `Input:`, or `Observation:`. `KEY` matches
  `^[A-Z_][A-Z0-9_]*$`, and the rest of the line is non-empty. Refuses a body
  that does not follow that format, naming the first bad item, and refuses
  when `review` is already `awaiting-human`. Prints the new comment id.
- **`report-runtime-failure`** (story only) —
  `issue story report-runtime-failure <storyId> --file <path|->` posts a
  comment (`role` `story-review`, `type` `runtime-failure`) whose body is the
  observation: what the runtime check exercised, what the Story required, and
  what happened. It sets `needsAttention` with `attentionReason`
  `Runtime check failed` and unsets `review`; `reviewedTasks` is unchanged.
  Prints the new comment id.
- **`report-reversal`** (story only) —
  `issue story report-reversal <storyId> --file <path|->` posts a comment
  (`role` `story-review`, `type` `reversal`) whose body names each diff
  finding and the human-directed change it would undo or rework. It sets
  `needsAttention` with `attentionReason` `Would reverse your change` and
  unsets `review`; `reviewedTasks` is unchanged. Prints the new comment id.
- **`ask-review-question`** (story only) —
  `issue story ask-review-question <storyId> --file <path|->` posts a
  thread-root comment (`role` `story-review`, `type` `review-question`) whose
  body is the question story review has about the human's standing guidance
  or about whether a finding would reverse a human-directed change.
  It sets `needsAttention` with `attentionReason` `Story review has a question`;
  `review` and `reviewedTasks` are unchanged. Prints the new comment id.
- **`standards set`** (review only) —
  `issue review standards set <reviewId> <submissionId> <file>` records
  coding-standards proposals for a submission whose assessment is `assessing`.
  `<file>` is JSON `{ proposals }` (`-` reads stdin). An empty list moves the
  assessment to `noGaps`; any proposal moves it to `ready`. See
  [Standards assessment](#standards-assessment).
- **`standards iterated`** (review only) —
  `issue review standards iterated <reviewId> <submissionId> <file>` reports
  an iterate pass on a submission whose assessment is `iterating`. `<file>` is
  JSON `{ outcomes, added }` (`-` reads stdin). It moves the assessment back to
  `ready`; a refused report also fails the pass. See
  [Standards assessment](#standards-assessment).
- **`standards applied`** (review only) —
  `issue review standards applied <reviewId> <submissionId>` reports that the
  accepted proposals were written to the coding-standards doc and moves an
  `applying` assessment to `applied`. See
  [Standards assessment](#standards-assessment).
- **`outline-check`** (review only) —
  `issue review outline-check unchanged|proposed|yes|not-now <reviewId> <submissionId>`
  records the outline check's verdict on a tasking submission and prints
  the check's new status (`waiting`, or `settled <version>`). See
  [Outline check](#outline-check).
- **`outline-check`** (story only) —
  `issue story outline-check unchanged <storyId> [--description-updated]` (and
  `POST /api/issues/:storyId/outline-check/unchanged`, optional body
  `{ descriptionUpdated: true }`) records an `unchanged` verdict on the
  Story's `commitSyncCheck`, settling it at the Effort's latest outline
  version with a summary comment on the Story, and prints or returns the
  updated record. `--description-updated` (the body field on HTTP) sets
  `descriptionUpdated: true` after the agent has rewritten the Story
  description; omitted, the field stays absent.
  `issue story outline-check proposed <storyId>` moves `checking` or
  `waiting` to `waiting` once the Story's check has written the pending
  draft. `issue story outline-check not-now <storyId>` discards that draft
  and settles `waiting` at the latest outline version with
  `verdict: "not-now"`.   `issue story outline-check yes <storyId>` publishes
  that draft as the next outline version and moves `waiting` to
  `reconciling`, after which the server reconciles the Story's work root.
  `issue story outline-check retry <storyId>` accepts only `failed`, clears
  `failure`, and re-runs the failed phase (`checking` for `phase: "check"`,
  resuming the recorded conversation or opening a new session when archived;
  `reconciling` for `phase: "reconcile"`, restarting the reconciler at the
  recorded version). `issue story outline-check dismiss <storyId>` accepts
  only `failed`, discards any pending draft owned by that Story, and settles
  the record with `verdict: "dismissed"` without changing the outline.
  Their HTTP actions (`proposed`, `yes`, `not-now`, `retry`, `dismiss`) take
  an empty body. Each prints or returns the updated record and refuses any
  status the action does not accept, naming both. See
  [Outline check](#outline-check).
- **`human-done`** (story only) —
  `issue story human-done <storyId> [--note <text>]` posts a comment (`role`
  `human`, `type` `human-response`) with `replyTo` set to the latest
  `human-request` thread root, and clears `review`. The note is the comment
  body; omitted or blank stores an empty body. Refuses when `review` is not
  `awaiting-human`. Prints the new comment id.
  `POST /api/stories/:id/human-done` with body `{ note?: string }` calls the
  same store operation and returns the comment.
- **`effort add`** — `issue effort add --in <projectId> --title <title>
  [--idea-file <path|->] [--stakeholder <pin>]`. Creates an Effort `partOf`
  that Project with that idea text and prints its id. `stakeholder` must be an
  available model pin (validated via `assertWritablePin`).
- **`effort view` / `get` / `set`** — `issue effort view <id>` prints the
  Effort's metadata and idea text. `stakeholder`, when set, prints as
  `stakeholder: <pin id>`, or `stakeholder: <id> -> <successor>` when that
  stored id is a retired built-in. `get` reads any `effort.json` field, and
  the derived `lifecycle` (see [Effort lifecycle](#effort-lifecycle)). `set`
  writes `title`, `archived`, `labels`, `stakeholder`, `novelty`,
  `blastRadius`, `needsAttention`, and the plan settings
  (`decompositionGate`, `executionGate`, `codeApprovalRequired`, `outOfBand`,
  `mergeBase`, `mergePolicy`); `--clear` applies to `mergeBase`,
  `mergePolicy`, `labels`, `stakeholder`, `novelty`, `blastRadius`, and
  `needsAttention`. A `novelty` or `blastRadius` value other than `low` or
  `high` is refused.
- **`effort delete`** — `issue effort delete <id>` deletes the Effort, the
  work roots and items it contains, and references to them.
- **`effort idea`** — `view <effortId>`, `set <effortId> --file <path|->`,
  `attach <effortId> <file>`, `files <effortId>`, `download <effortId> <name>`,
  and `remove <effortId> <name>` read and write the idea text and the files
  under the Effort's `idea/` directory. The Effort page edits the idea
  through `PATCH /api/issues/:effortId` with `{ ideaText }` and the
  `/api/issues/:effortId/idea/files` routes until outline version 1 exists;
  after that the page shows the idea read-only, and the PATCH and
  `effort idea set` answer the same `409` `conflict`. The idea file verbs
  stay writable so retro can attach evidence.
- **`effort outline view`** — `issue effort outline view <effortId>
  [--version <n>]` prints the latest saved outline body, or version `<n>`. A
  version past the latest, or a non-integer, is an error.
- **`effort outline set`** — `issue effort outline set <effortId> --file
  <path|->` saves the next outline version when the text differs from the
  latest, and keeps every prior version. The same text does not add a
  version. While a draft is open, the save is refused with `409` `conflict`,
  and the error names the draft's owner: the review (`review` on the error
  body) or the Story (`story`). A planner
  session on the Effort uses this save for each revision and does not start
  reconciliation; a context question leaves the saved body unchanged.
- **`effort outline versions`** — prints each saved version number, oldest
  first, one per line.
- **`effort outline diff`** — `issue effort outline diff <effortId> <from>
  <to>`. Unified diff of body `<from>` against body `<to>`
  (`--- version/<from>`, `+++ version/<to>`). Identical bodies print nothing
  and exit 0. A version out of range, or a non-integer, is an error.
- **`effort outline draft set`** — `issue effort outline draft set <effortId>
  <file>`. The outline-check gate's write. The file (`-` reads stdin) is the
  body. When a draft is already open, this replaces its text and keeps its
  owner. When none is open, this opens one owned by the single outline check
  in `checking` for this Effort, across review submissions and Story
  commit-sync checks: stored as `{ body, review, submission }` for a review
  submission, or `{ body, story }` for a Story. It does not add a version.
  No open draft and no such check, or more than one such check, is an error.
- **`effort outline draft approve`** — settles that draft's outline-check
  gate as `yes`, the same path as `issue review outline-check yes` for a
  review-owned draft (prints `settled <version>`) and
  `issue story outline-check yes` for a Story-owned one (prints
  `reconciling`).
- **`effort outline draft discard`** — settles that draft's outline-check
  gate as `not-now`, the same path as `issue review outline-check not-now`
  for a review-owned draft and `issue story outline-check not-now` for a
  Story-owned one. Prints `settled <version>`. An Effort with no pending
  draft is an error.
- **HTTP** (outline body) — `GET /api/issues/:effortId/outline/body?version=<n>`
  returns `{ version, body }`. `GET /api/issues/:effortId/outline/diff?from=<n>&to=<m>`
  returns `{ from, to, diff }` where `diff` is the same unified diff as
  `issue effort outline diff`. A missing or non-integer version, or a version
  past the latest, is an error.
- **HTTP** (outline draft) — `PUT /api/issues/:effortId/outline-draft` with
  `{ body }` rewrites the open draft's text, whichever check owns it, and
  returns the draft (`{ body, review, submission }` or `{ body, story }`).
  It does not add a version and does not open a draft.
  `POST /api/issues/:effortId/outline-draft/approve` with `{}` settles a
  review-owned draft's gate as `yes` and returns the settled outline check;
  a Story-owned draft is refused.
  `DELETE /api/issues/:effortId/outline-draft` settles the gate as `not-now`
  for either owner and returns 204. Unknown fields are refused. While a
  draft exists, `GET /api/issues/:effortId` includes it as `pendingDraft`.
  A missing draft, a gate that is not `waiting`, or a draft that matches the
  saved body on approve is an error. Approve's refusal happens before the
  version is saved.

### Global ops

```
issue apply|tree|summary|list|discriminator|trace
```

- **`apply`** — declarative upsert; see [`apply` doc format](#apply-doc-format).
- **`summary <id>`** — Project → … → target chain for agent bootstrap
  (Project → Effort, or Project → root → Story → Task).
  (`summary`'s `Workspace:` line remains the bootstrap contract for
  [Project workspace](#project-workspace) resolution.)
  A work root that stores `source` prints `Source: <id> — <title>` under its
  line, naming that source work root. A Story that stores `copiedFrom` prints
  `Copied from: <id> — <title>` under its line, naming the Story it was copied
  from. The title is omitted when that id is not in the store. A Task on a
  derived work root therefore names the source work root, and a Task in a
  copied Story also names the source Story.
- **`tree [id]`** — optional positional `[id]` scopes the subtree (no title
  lookup). Omitted = all projects; project / Effort / work root / story scopes
  the subtree; task refused. Under a Project, `tree` prints its Efforts. An
  Effort prints an
  `effort <id>  <title>  [chips]` line (`archived`, `labels=`), then each of
  its work roots in `order` as `root <id>  [chips]` (`mergeBase`,
  `mergePolicy`, `source`, `merged`, `superseded`, `behind`,
  `hasRunnableStory`, `released`, `queued`) with its Stories
  and Tasks beneath (stacked Stories nest under their fork point). Archived
  Efforts print only with `--show-archived`.
- **`list [kind] [--in <containerId>]`** — optional kind positional filters
  output to one issue kind (`project` | `root` | `story` | `task` | `review`);
  `--in` scopes to a project / Effort / work root / story subtree (task refused;
  omitted = all projects). Both are optional and combinable. JSON shape
  `issues` / `derived` / `problems`, filtered to the same visible id set.
  `--show-archived` unchanged. Label chips / no CLI label filter: see
  [Project labels](#project-labels).
- **`discriminator view`** — `issue discriminator view` prints both model
  matrices from [`discriminator.json`](#discriminator-store). One line per
  cell, `<matrix> <row> <column> <key>`. `implement low mid composer-2.5` is
  Judgment `low` and Verification difficulty `mid`. `plan high low
  cursor-grok-4.7` is Novelty `high` and Blast radius `low`. A retired
  built-in key prints as `<id> -> <successor>` in place of the bare id. A
  stored key that is not an available model pin (or a retired built-in
  resolving to one) appends ` unavailable`. A missing file prints the in-code
  defaults. A malformed file exits nonzero and names the file and the bad
  entry.
- **`pin list`** — `issue pin list` prints one tab-separated line per model pin
  from the [model pin service](#model-pins): id first, then nickname (`-` when
  unset), base model, comma-separated `key=value` parameter values (`-` when
  none), and availability (`available`, or `unavailable` with its reason).
  Retired built-ins print after the live pins as
  `<id>\t-\t-\t-\tretired -> <resolvesTo>`.
- **`trace list`** — prints `{ traces, malformedLines }` JSON from the
  [trace store](#trace-store) of the store this process serves: summaries
  newest `startedAt` first. Filters: `--source`, `--name` (exact),
  `--since` / `--until` (ISO time or a span ago like `2h`), `--marked`
  (traces a slow marker covers), and `--limit` (default 50). `--help`
  documents the shape. Loads no agent SDK, Playwright, or agent services
  module.
- **`trace show`** — `issue trace show <traceId>` prints
  `{ trace, serverSpans, markers, malformedLines }` JSON from the
  [trace store](#trace-store) of the store this process serves: `trace` is
  `{ summary, detail }` (`detail` is null when none was kept), `serverSpans`
  holds `{ summary, detail }` for each server span sharing a client
  interaction's `traceId` (earliest `startedAt` first; empty for server and CLI
  traces), and `markers` holds the slow markers covering them (earliest `at`
  first). Exits non-zero when `<traceId>` is not found. `--help` documents the
  shape. Loads no agent SDK, Playwright, or agent services module.
- **`trace stats`** — `issue trace stats` prints
  `{ names, folded, malformedLines }` JSON from the [trace store](#trace-store)
  of the store this process serves: `names` holds
  `{ name, source, count, p50, p95, trend: [{ day, p50, p95 }] }` per
  `(source, name)` (nearest-rank milliseconds, slowest `p95` first,
  stream-flagged traces excluded, `trend` sorted ascending by UTC day), `folded`
  holds `{ route, names }` for interaction names folded into `other` (read from
  `attrs.route` and `attrs.foldedName`), and `malformedLines` counts skipped
  lines. Filters: `--source`, `--since` / `--until` (ISO time or a span ago
  like `2h`), and `--sha` (full app git sha or prefix). `--help` documents the
  shape. Loads no agent SDK, Playwright, or agent services module.

<a id="kind-scoped-get--set"></a>

### Kind-scoped `get` / `set`

Field read/write:

- `issue <kind> get <id> <field>`
- `issue <kind> set <id> <field> [value] [--clear] [--add <ids...>] [--remove <ids...>] [--rename <oldId> <newId>] [--file <path|->] [--reason <text>]`

Field names are camelCase, identical to schema / `issue.json` keys. There is no
cross-kind `get`/`set`; shared fields are repeated on each kind that owns them.

Prefer `issue <kind> get <id> <field>` for scalar reads — do not parse
`view` / `summary` / `tree` for a single field.

#### `get`

- Prints the value alone on stdout (composable in `$(...)`).
- Scalars raw; arrays/objects as JSON.
- Unset optional → empty stdout, exit 0. Fields with a schema default print that
  default: a Story with no reviewed Tasks prints `[]` (arrays as JSON), not
  empty stdout.
- Readable surface is **wider than set**: any stored field for that kind plus
  derived fields (`rootStatus`, `storyStatus`, `merged`, `behind`, `blocked`, `mergeBase`, `mergeBaseRef`, `behindMergeBase`, `mergeSettingsLock`, `outlineCheckOpen`, `outlineCheckStoryId`, `worktree`, `openLinkedThreadRoots`, …).
- Includes `description` and `attentionReason` as readable fields.

#### `set`

- Typed coercion + validation; same `update` + `checkIntegrity` write path as
  `apply` / `add`.
- Per-kind **set** allowlists (not a flat shared allowlist). Shared machinery is
  only coerce/dispatch (bool/enum/JSON/array/`--clear`/`--file`/`--reason`).
- `order` is not settable. Story `mergeBase` on **get** is derived and is
  not settable. Work root `mergeBase` and `mergePolicy` sets write
  `mergeBaseOverride` and the merge-policy override through
  `setRootMergeSettings` in `human` mode (see
  [stacked-PR merge model](#the-stacked-pr-merge-model)).
- `attentionReason` is not directly settable (see
  [`needsAttention`](#needsattention)).
- **CLI/UI parity:** `set` can do anything the UI edit form can, including
  *clearing* fields via `--clear` (behaviors below).

##### Set allowlists

| kind | settable fields |
| --- | --- |
| project | `title`, `workspace`, `setupCommand`, `trunk`, `mergePolicy`, `maxImplementingRuns`, `autonomous`, `labels`, `supportingDocs`, `runtime`, `secrets`, `description` |
| story | `title`, `needsAttention`, `archived`, `partOf`, `branchName`, `stackedOn`, `coversOutlineVersion`, `locked`, `prUrl`, `prDescription`, `merged`, `needsRebase`, `review`, `reviewedTasks`, `retro`, `labels`, `description` |
| task | `title`, `needsAttention`, `archived`, `partOf`, `status`, `commits`, `noDiff`, `coversOutlineVersion`, `judgment`, `verificationDifficulty`, `model`, `description` |
| root | `needsAttention`, `archived`, `mergeBase`, `mergePolicy` |

`issue root get <id>` reads `mergeBase` (the stored override), `mergePolicy`
(effective), `merged`, `releasedAt`, `effort`, `source`, `leftOut`,
`createdByDecomposition`, `superseded`, `supersededBy`, `activeWorkRoot`,
`outlineCheckStoryId`, `mergeSettingsLock`, and the work-queue fields. An
Effort's fields are set with `issue effort set` (see
[CLI surface](#kind-scoped-ops)).

`issue task add-commit <taskId> <sha>` appends one full sha to Task `commits`
and refuses a sha already present on that Task. Whole-series replace uses
`issue task set <taskId> commits '<json array>'`.

##### Value parsing

- Enums: literal strings.
- Booleans: only `true` / `false`.
- Arrays (`reviewedTasks`, assignment `labels` on story): full replace
  takes a positional JSON array; incremental edits use `--add <ids...>` /
  `--remove <ids...>` (variadic ids). Exactly one mode per call — positional
  value, `--add`, `--remove`, and `--clear` are mutually exclusive.
- **Project `labels` (catalog):** `--add` upserts one JSON object by `id`
  (object via `--add '{…}'`, `--file <path|->`, or positional JSON);
  `--remove <ids...>`; `--rename <oldId> <newId>`; `--clear` → `[]`. Modes are
  mutually exclusive. See [Project labels](#project-labels).
- **Project `supportingDocs`:** no positional value. Set one key with
  `--doc vision|codingStandards|designSystem|gateRubric|verification` plus exactly one of
  `--attachment <name>` or `--workspace <path>`. `--clear` blanks the whole
  field; `--clear --doc <key>` removes one key. See
  [Project supporting docs](#project-supporting-docs).
- **Project `runtime`:** no positional value. Set one phase with
  `--phase build|start|readiness|seed|redeploy|baseUrl` plus `--file <path|->`.
  `--clear` blanks the whole field; `--clear --phase <name>` removes one phase.
  See [Project runtime](#project-runtime).
- **Project `secrets`:** no positional value. Set one key with
  `--key <KEY>` plus `--file <path|->`; remove one with `--key <KEY> --clear`.
  See [Project secrets](#project-secrets).
- `--clear` (mutually exclusive with a positional value / `--add` / `--remove` /
  `--rename`):
  - **Clearable scalars** (`branchName`, `stackedOn`,
    `prUrl`, `prDescription`, `workspace`, `setupCommand`, `review`, `retro`, `mergeBase`,
    Task `judgment`, `verificationDifficulty`, `model`, Story and Task
    `coversOutlineVersion`, Effort `novelty`, `blastRadius`): blanks the
    field (absent / `null`).
  - **`reviewedTasks`** / assignment **`labels`**: sets `[]` (empty array, not null).
  - **Project `labels`**: sets `[]` (empty catalog).
  - **Project `supportingDocs`**: blanks the field (absent / `null`); with
    `--doc <key>`, removes only that key.
  - **Project `runtime`**: blanks the field (absent / `null`); with
    `--phase <name>`, removes only that phase.
  - **Project `secrets`**: `--clear --key <KEY>` removes one key (no whole-field
    clear).
  - **`needsAttention`**: sets `false` and clears `attentionReason` (same as
    `needsAttention false`).
- `description`: omit positional value when `--file <path|->` is passed.
  `--file` is the generic "value from a file" flag. Kind-scoped `add` uses the
  same `--file` for seeding `description.md`.

##### `needsAttention`

- `issue <kind> set <id> needsAttention true --reason <text>` — `--reason` is
  required.
- `issue <kind> set <id> needsAttention false` — also clears `attentionReason`.
- `issue <kind> set <id> needsAttention --clear` — equivalent to `false`.

## On-disk layout

The `issues/` directory holds one directory per issue; it is the source of
truth (no database).

```
issues/<id>/
  issue.json        # metadata + relationships (machine-readable)
  description.md    # the spec/description. GFM; may contain issue: links
  comments.jsonl    # append-only per-issue comment log, one message object per line
  attachments/      # optional; opaque files for any kind with attachments
```

- `description.md` and `comments.jsonl` are discovered **by convention** from `<id>`
  (there are no path fields, so there can be no dangling file refs). Both are
  optional; absent means empty.
- `attachments/` is likewise by convention: no manifest; scan the directory.
  Allowed on every kind with the attachments capability. See
  [Attachments](#attachments).
- `<id>` = directory name, mirrored in `issue.json.id`, **stable** across title
  edits, and globally unique across all kinds. A Story review is the exception:
  its directory is `review` and its id lives in `review.json`. Its *origin* depends on the
  writer, but the result is the same kind of id either way:
  - kind-scoped `add` **derives** it as a slug from the title at creation,
    adding a numeric suffix on collision (`add-auth`, `add-auth-2`);
  - the declarative [`apply`](#apply-doc-format) doc requires an
    **author-chosen** id on every node (kebab, unique, slug-safe, and
    title-independent, so it survives retitles and lets `issue:<id>` cross-links
    be authored before anything exists);
  - [derive](#derive) **assigns** the work root it mints the id
    `<effortId>-<X>-<Y>` (see **Work root** under [Kinds](#kinds)).

  An id is never *only* a title-slug: once written it is a stable handle
  decoupled from the title, whatever produced it. The one exception is the
  rename [Approve](#shape-proposals) makes of a work root named
  `<effortId>-<X>`. No other write changes an id.

An Effort is a directory beside the issue directories. Its work roots,
Stories, and Tasks live inside it and are still addressed by bare id; a
bare id resolves to its nested directory. Each item directory holds the same
files as a top-level issue directory.

```
issues/<effortId>/
  effort.json                 # the Effort record
  idea.md, idea/              # idea text and idea files
  notes.md                    # the human's freeform notes; absent until first saved
  outline/<n>.md              # outline version n (n starts at 1); also the pending draft and mockup bundles
  roots/<rootId>/root.json    # one work root
  roots/<rootId>/proposals/<slot>.json  # that work root's shape proposal slot (primary, secondary)
  roots/<rootId>/proposals/fill.json    # decomposer conversation filling that work root after a proposal is applied
  items/<id>/issue.json       # a Story or Task in this Effort, plus its description.md, comments.jsonl, attachments/
  items/<storyId>/review/review.json  # that Story's one Review
```

A new Story or Task whose parent lives in an Effort is written under that
Effort's `items/`. Two directories holding one id are a store problem
(`duplicate issue id "<id>" at <path>`), and the later one is left out of the
graph. Deleting an Effort deletes its roots and items with it.

A Story has at most one Review, at `<storyDir>/review/review.json` (under
`items/<storyId>/` when the Story is in an Effort, and under the Story
directory otherwise). The directory name is `review`; the review id is the
record's `id`. Opening a Review for a Story writes that file and refuses when
the Story already has one. The review reads the Story's worktree and `prUrl`.
It does not get a checkout or a stored pull request of its own. A Review that
already has its own `issues/<id>/issue.json` keeps that file and its checkout.

Opening a Review of a pull request opens the Review of the Story whose `prUrl`
is that pull request. When no Story links it, one write creates an Effort
titled from the pull request, with `mergeBase` set to the pull request's base;
a work root stamped from it; one Story with `locked` true, `branchName` set to
the head branch, and `prUrl` linked; one done Task per first-parent commit over
`origin/<base>`, oldest first, each with that commit in `commits`; and the
Story's Review. A pull request with no commits is refused. The Story worktree
is then created on `branchName`: an existing local branch of that name is
attached, otherwise the branch is created at the pull request head. The
Effort is merged when that Story merges.

### Discriminator store

`discriminator.json` is a peer of the `issues/` directory, beside
`app-config.json`. It holds the two model matrices. `implement` is Judgment
× Verification difficulty (`low`, `mid`, `high` on each axis). `plan` is
Novelty × Blast radius (`low`, `high` on each axis). Each cell is one model
pin id.

A missing file reads as the defaults kept in code. A file that is not JSON,
or that does not match this shape, fails the read. The error names
`discriminator.json` and, when a schema check fails, the bad entry. The next
read sees a hand edit; nothing caches the file.

`GET /api/discriminator` returns `{ implement, plan, options }`, sourcing cell
availability and options from the [model pin service](#model-pins). Each cell
is `{ key, unavailable }`. `unavailable` is true when the stored key is not an
available model pin (or a retired built-in resolving to one). `options` is
`{ key, displayName }` for every available live pin (built-ins in code order,
then settings pins), where `displayName` is the pin's nickname when set,
otherwise its id. A malformed file is a server error whose message is that
parse failure.

`PUT /api/discriminator/:matrix/:row/:column` with `{ value }` writes that
cell and returns the same view. `value` must be an available model pin
(validated via `assertWritablePin`). A refused value is `400` naming the value,
why it was refused (not a pin, a retired built-in with its successor, or the
pin's unavailability reason), the closest available pin ids, and
`issue pin list`. An unknown matrix, row, or column is `400`. When
`discriminator.json` is missing, the write creates it: that cell is `value`
and every other cell is the in-code default. A malformed file fails the write
and is left unchanged.

`POST /api/discriminator/:matrix/reset` writes that matrix's in-code defaults
and leaves the other matrix as stored. An unknown matrix is `400`. A malformed
file fails the reset and is left unchanged. The response is the same view as
`GET`.

`issue discriminator view` prints the same matrices. See
[Global ops](#global-ops).

**Live updates.** The server watches `discriminator.json` on disk. A create,
write, or delete — whether from the app or a hand edit — publishes
`{ type: "change" }` on the `discriminator` live topic. Clients subscribe on
the multiplexed `/api/ws` socket the same way as for `issues`. Each frame
invalidates the issue list and issue detail queries so Task `resolvedModel`
badges refresh after a matrix edit.

### Trace store

`traces/` is a peer of the `issues/` directory and holds timing traces of the
processes that serve that store, so each verification stack and test reads
and writes its own traces.

```
traces/
  summaries/<source>-<YYYY-MM-DD>.jsonl   # one summary per trace
  details/<source>-<YYYY-MM-DD>.jsonl     # full span detail of slow traces
  markers/<source>-<YYYY-MM-DD>.jsonl     # slow markers
```

- **Segments.** One file per source (`client`, `server`, `cli`) per UTC day
  per record kind. A summary or detail lands in the segment of the day the
  trace started; a marker in the day it was placed.
- **Writes.** Each record is one JSON line written with a single append call.
  Writers take no lock.
- **Records.** Summary `{ id, source, name, startedAt, durationMs, state, sha,
  traceId?, stream?, attrs }`; detail `{ id, spans: [{ name, offsetMs,
  durationMs, attrs? }] }`; marker `{ id, at, traceId?, note? }`. `sha` is
  the app git sha, null when the app is not a git checkout. `traceId` links a
  client interaction to the server spans it caused. A marker covers the trace
  it names and every trace that overlaps the 15 s before `at`. A note is
  saved by appending the marker again with `note`, so a reader keeps the last
  record of each marker `id`. A route
  records at most 50 distinct interaction names. A further distinct name is
  stored as `other` for that route, and the summary carries `attrs.route`
  and `attrs.foldedName` (the real name).
- **Malformed lines.** A reader skips a line that is not a valid record and
  counts it.
- **Retention.** At boot and daily, the server deletes whole segments:
  summaries and markers older than 30 days, details older than 3 days, then the
  oldest segments first until `traces/` is under 200 MB. Retention never
  rewrites a segment. The CLI only appends.
- **CLI spans.** Every `issue` invocation appends one `cli` summary when it
  exits, with no server involved. Its name is the command without ids or
  arguments (e.g. `issue story view`); `state` is `ok` or `error` from the
  exit code. `attrs` carries `exitCode`, `runtime` (`bundle` or `source`),
  `fileOps`, `launches`, `storeSize` (issue records read, null when the
  command read no store), and `phases` (`startupMs`, `storeReadMs`,
  `deriveMs`, `outputMs`). Invocations over 500 ms also append full span
  detail (`startup`, `storeRead`, `derive`, `launch`, and `output` sub-spans).
  A span that cannot be written prints a warning to stderr and leaves the exit
  code unchanged.
- **Server spans.** Every `/api` request appends one `server` summary when its
  response closes. Its name is the method and route pattern (e.g.
  `GET /api/projects/:projectId/worktrees`; `GET (no route)` when no route
  matched); `state` is `ok` below status 400 and `error` otherwise; `traceId`
  is the request's `x-trace-id` header when it carried one. `attrs` carries
  `status` (null when the connection closed before a response started), `path`
  (the concrete path), `launches`, `launchBlockMs` (the main-thread
  milliseconds each launch took to start, in launch order), `fileOps`,
  `eventLoopDelayMs` (the longest event-loop delay sampled while the request
  ran, and the delay it was already waiting behind when the server reached
  it), `rssBytes`, `heapUsedBytes`, `storeSize` (issue records read, null when
  the request read no store), and `brokerRestarts` (`{ at, exitCode, signal }`
  each) when the spawn broker restarted while the request was in flight, or
  since the previous request when none was. Launches and file operations count
  toward the request whose async context caused them. Requests over 100 ms
  also append full span detail (`storeRead`, `derive`, and `launch`
  sub-spans); the server holds the detail of faster requests in memory for
  15 s. The `/api/ws` connection and any `text/event-stream` response are
  recorded when they close, with `stream: true`.
- **Client interactions.** The browser records every discrete input (a click,
  a key press, a form submit, a history navigation, and the page load) as one
  interaction, and `POST /api/traces` with `{ records, details? }` appends
  each record as a `client` summary whose `id` is the interaction's trace id;
  it answers `204`. The browser posts its finished interactions every 5 s
  and when the page hides. The name is the route pattern, then the input and
  what it landed on:
  - a click on a control is the control's role and label, e.g.
    `/projects/:projectId · button Archive`;
  - a role that carries data (link, row, tree item, option, grid cell) is
    named by the nearest labelled region instead of its label, e.g.
    `/ · link in Efforts list`;
  - a key press is `key <key>` and the control, e.g.
    `/chat · key Enter · textbox Message`; a typed character is `character`
    whatever it is, and a shortcut keeps its modifiers, e.g. `Meta+k`;
  - a submit is `submit`, a navigation `navigation`;
  - an input on no control is named by the nearest labelled region, e.g.
    `/ · click in Efforts list`;
  - `data-trace-name` on an element replaces its part of the name.

  A label loses its numbers on the way into a name, so `Efforts 12` and
  `Efforts 13` are one name; the value of a field is never read. How many
  of those names a route stores follows the cap in [Records](#trace-store).
  A click or submit the browser dispatches for an input it has already
  delivered (Enter on a button, a label's control, a button's form) joins
  that input's interaction. Every request the shared request client starts
  while an interaction is open carries its trace id as `x-trace-id` and
  keeps it open; a `refetchInterval` tick and a request sent with
  `background: true` do neither. `state` is `settled` when those requests
  have returned and the result has painted (the last paint before the main
  thread goes idle), `unsettled` when the interaction
  is still pending 15 s after its input, and `superseded` when a newer input
  cut it off; `durationMs` runs from the input to that moment. `attrs`
  carries `route` (the pattern), `path` (the concrete path), `input` (`click`,
  `key`, `submit`, or `navigation`), `label` (the control's label as
  rendered, when it has one), `nextPaintMs` (input to the next paint, null
  when the interaction ended first), `requests` (how many it waited for), and
  `overheadMs` (the time tracing itself took). Interactions over 200 ms also
  append full span detail: one span per request it waited for, then one per
  Long Animation Frames entry (`long animation frame`) and Event Timing entry
  (`event <type>`, e.g. `event click`) that overlaps the interaction. Event
  Timing reports events whose next paint took 104 ms or more. Each browser
  entry span carries `attrs.entryType` (`long-animation-frame` or `event`); a
  frame adds `blockingMs`, `renderMs`, and the `scripts` the browser
  attributes it to, and an event adds `inputDelayMs` and `processingMs`. A
  browser without an entry type records interactions without its spans, and
  an entry the browser reports after the detail was sent is not in it. The
  browser holds the detail of faster interactions in memory for 15 s.

Read traces with [`issue trace list`, `issue trace show`, and `issue trace stats`](#global-ops).
The Performance page (`/performance`) reads through the same service:
`GET /api/traces/stats?source=&from=&to=&withoutTraceId=` answers what
`issue trace stats` prints, `GET /api/traces?source=&name=&withoutTraceId=&limit=`
what `issue trace list` prints, and `GET /api/traces/:traceId` what
`issue trace show` prints (`404` for an unknown trace). The page has no Project
filter. A trace's timeline names the Project it ran under: the segment of its
`attrs.path` that its route pattern names `:projectId`.

**Mark slow** in the sidebar footer, beside the Performance link — or via
`Ctrl+Shift+.` (`⌘+Shift+.` on macOS) from any screen, including in text fields
— places a slow marker at that moment through `POST /api/traces/markers` with
`{ at, traceId? }`, which appends a `client` marker and answers `201` `{ id }`.
Its tooltip names only the viewer's platform hotkey (`Mark slow — ⌘⇧.` on macOS,
`Mark slow — Ctrl+Shift+.` elsewhere). `traceId` is the latest interaction that
ended in the 15 s before; opening the sidebar and triggering Mark slow are never
that interaction, and with none the marker carries no `traceId`. The browser
sends the held detail of its interactions in that window, and the server stores
the held detail of its requests in it, so the traces that ended in it keep full
detail. On a phone, Mark slow closes the sidebar sheet. A toast names the
interaction (`Marked slow: <name>`, or `Marked slow: no recent interaction` with
"The moment is recorded.") and dismisses on its own, except while its one-line
note field has focus or text. Enter or **Save** in that field saves the note
through `PATCH /api/traces/markers/:id` with `{ note }` (non-empty after
trimming), which appends the marker again with `note` and answers `204`; an
unknown marker id is `404`. `GET /api/traces/markers` returns stored markers,
newest `at` first, each paired with the client interaction its `traceId` names
(or `null` when it named none or that summary is no longer stored). The
Performance page's Client interactions tab lists those slow markers with time,
attached interaction, and note; selecting one selects its name and opens its
trace.

### Model pins

The pin service (`app/server/services/model-pins.ts`) is the single source of
model pins and owns refreshing the on-disk SDK catalog
(`model-slug-catalog.json`, peer of `issues/`).

- **Built-in pins.** Five live built-in pins live in code; each carries an id,
  a base catalog model id, and one advertised value for every parameter its
  base model advertises (`composer-2.5`, `cursor-grok-4.7`,
  `claude-opus-5-5-thinking-high` with `effort=high`, `context=300k`,
  `fast=false`, `claude-fable-5-2-thinking-high-fast`, and
  `gemini-4-neon-high`). The live catalog check
  (`app/server/services/built-in-model-pins.live.test.ts`) iterates every built-in
  pin and requires full parameter coverage.
- **Retired built-ins.** A release retires a built-in in code with a declared
  successor (e.g. `cursor-grok-4.5 -> cursor-grok-4.7`). Chains resolve to a
  live built-in; boot validates the declaration set and refuses any set that
  loops, ends at a retired id with no successor, collides with a live built-in,
  duplicates an id, or names a non-built-in successor. `retiredBuiltIns()`
  returns `{ id, resolvesTo }` for each retired built-in. Role-file boot
  validation (`validateRoleBodies()`) accepts live built-in pins only and
  refuses a retired id, naming its live successor; availability is not checked
  at boot.
- **Settings pins and overrides.** `model-pins.json`, a peer of `issues/`
  beside `discriminator.json`, holds install-wide `{ pins, overrides }`; a
  missing file is empty. A settings pin is `{ id, nickname?, baseModel,
  params }`. Its kebab-case id is typed at creation, is immutable, and is
  unique among all pins and retired built-in ids; everything else is
  editable. Stored model values name the pin, so changing its base model
  moves every reference with it. A built-in override is `{ id, nickname?,
  params }` for a live built-in; while one is stored the built-in reads with
  that nickname and those values and `overridden` is true. Resetting removes
  the override and the built-in reads as defined in code again. A file that
  is not JSON, fails the schema, reuses a built-in or retired id for a
  settings pin, repeats an id, or overrides a non-built-in fails the read,
  naming the file and the bad entry. The store backup mirror copies the file
  to its root with `discriminator.json`.
- **Complete on write.** Create, edit, and override are refused (`400`)
  unless the base model is in the catalog and every parameter it advertises
  has exactly one advertised value, with no other parameters. Moving a
  settings pin to another base model requires that model's full parameter
  set in the same edit. An edit that leaves the parameters as stored is
  re-checked too, so an unavailable pin is fixed by supplying the new set.
- **Deleting a settings pin.** A stored model value names a pin in five
  places, the pin's references: Task `model`, Effort `stakeholder`, model
  mapping cells, the stored primary and secondary decomposer slots, and
  conversation models (archived issues and conversations included). A
  settings pin with no references is removed. A referenced one needs a
  replacement pin, which must be an available live pin other than the one
  deleted (a retired built-in id is refused, naming its successor); every
  reference is rewritten to it, then the pin is removed. Built-in and retired
  built-in pins cannot be deleted. The rewrite is the shared service operation
  `rewriteModelReferences(rewrites)` (`app/server/services/model-references.ts`):
  it points each stored value that is a key of the map at its target without
  write validation, leaves conversation history untouched, and returns the
  count it rewrote per reference kind. Task rewrites bump `updatedAt`;
  conversation rewrites do not.
- **Derived availability.** Availability is derived from the catalog on every
  read, never stored. A pin is `{ state: "available" }` when its base model is
  in the catalog, every parameter value it sets is advertised, and every
  parameter its base model advertises is set by the pin. Otherwise it is
  `{ state: "unavailable", reason, parameter?, value? }` with reason
  `base-model-gone`, `value-gone` (naming `parameter` and `value`), or
  `missing-parameter` (naming `parameter`). Unavailable pins stay listed.
- **Resolution.** `resolvePin(id)` returns the SDK `ModelSelection` with the
  pin's full parameter set (a built-in's override and settings pins
  included), resolving retired built-in ids through their
  successor chain, or throws `PinResolutionError` carrying the reason
  (including the resolved live pin's unavailability reason when the pin at the
  end of a retired chain is unavailable).
- **Conversation runs.** Every conversation run (first prompt, send, and
  resume) resolves the conversation's stored model through `resolvePin` and
  sends that selection, so a retired built-in runs on the live pin its chain
  ends at. A value `resolvePin` refuses starts nothing: the conversation
  records an error event naming the value, why it cannot run, and that the fix
  is picking an available pin or editing the pin in settings, and the start
  fails where that path reports a failed start. Reading the conversation and
  its history is unaffected.
- **Write validation.** `assertWritablePin(value)` returns the pin id when
  `value` names a live, available pin, or throws a `validation` `IssueError`
  (`400` on HTTP, exit `1` on CLI) naming the value, why it was refused (not a
  pin, a retired built-in with its successor, or the pin's unavailability
  reason), the closest available pin ids (pins whose base model is `value`
  first, then nearest ids by spelling), and `issue pin list`. Task `model`,
  Effort `stakeholder`, model mapping cells, the primary and secondary
  decomposer model slots, and conversation models (create, change, and channel
  and planning session start) validate writes through `assertWritablePin` on CLI
  and HTTP. A conversation create that names no model defaults to the built-in
  pin `composer-2.5`.
- **Catalog refresh.** The pin service refreshes the on-disk catalog at server
  boot, on CLI runs, and when pins are listed, at most once an hour
  (`MODEL_PIN_CATALOG_TTL_MS`), plus on demand via `refreshCatalog()`. A failed
  SDK call keeps the last good on-disk copy; when no usable copy exists on disk,
  refresh fails loud.
- **HTTP & CLI.** `GET /api/model-pins` refreshes the catalog if stale and
  answers `{ pins, retired, catalogFetchedAt }`: built-ins in code order,
  then settings pins. `issue pin list` prints one line per live pin followed
  by retired built-ins (see [Global ops](#global-ops)). The writes below
  refresh the catalog if stale before checking completeness and answer the
  written pin's `PinView`:
  - `POST /api/model-pins` with `{ id, nickname?, baseModel, params }`
    creates a settings pin (`201`). An id already taken by a pin or a
    retired built-in is `409`.
  - `PATCH /api/model-pins/:id` with `{ nickname?, baseModel?, params? }`
    (at least one; `nickname: null` clears it) edits a settings pin. On a
    built-in it writes the override, keeping stored values for omitted
    fields, and refuses `baseModel` (`400`). A retired id is `400`; an
    unknown id is `404`.
  - `DELETE /api/model-pins/:id/override` resets a built-in. A built-in
    with no override, or an unknown id, is `404`; a settings pin or retired
    id is `400`.
  - `DELETE /api/model-pins/:id` with `{ replacement? }` deletes a settings
    pin and answers `{ id, replacement?, rewritten }`, with `rewritten` the
    per-kind counts it rewrote (all zero without a replacement). A
    referenced pin without `replacement` is `409` with `references` (the
    counts) in the body. A replacement that is the deleted pin, not a live
    pin, or unavailable is `400` naming why. A built-in or retired id is
    `400`; an unknown id is `404`.
  - `GET /api/model-pins/:id/references` answers `{ taskModel,
    effortStakeholder, mappingCells, decomposerSlots, conversations }`, the
    count of stored values naming a live or retired pin id; an unknown id
    is `404`. It reads the store only, without a catalog refresh.
  - `GET /api/model-pins/catalog` refreshes the catalog if stale and
    answers `{ fetchedAt, models: [{ id, displayName, parameters: [{ id,
    displayName?, values }] }] }` with `values` the advertised value
    strings, for the pin editor. `POST /api/model-pins/catalog/refresh` re-reads the catalog now
    and answers the same shape.
  - When the SDK cannot list models and no usable on-disk catalog exists,
    these routes answer `502`.

## `issue.json` schema

A single kind-discriminated zod schema (`app/server/schemas.ts`) is the one
source of truth for validation, on both read and write. Which fields are present
depends on `kind`.

Common to every kind:

| field | type | notes |
| --- | --- | --- |
| `id` | string | directory name, except a Story review (`review.json`), whose id is the record's `id` |
| `kind` | `"project"` \| `"root"` \| `"story"` \| `"task"` \| `"review"` | discriminator; an Effort is `effort.json`, not an `issue.json` |
| `title` | string | non-empty |
| `order` | int | sibling position within its parent group; defaults `0` |
| `createdAt` | ISO string | set at create |
| `updatedAt` | ISO string | bumped on every write |

Common to **work root / Story / Task** (but **not** Project):

| field | type | notes |
| --- | --- | --- |
| `needsAttention` | boolean | defaults `false` |
| `attentionReason` | string \| null | defaults `null` |

Project — the common-to-every-kind fields plus:

| field | type | notes |
| --- | --- | --- |
| `workspace` | string? | absolute path to the local git checkout this Project covers; the cwd repo-touching agents run in (see [Project workspace](#project-workspace)) |
| `setupCommand` | string? | optional shell command line run inside a new worktree after creation, except a pull request review's Story worktree; also run before `build` on every review runtime boot, so it must be safe to re-run |
| `trunk` | string | default git ref for derived `mergeBase` when no `mergeBaseOverride` applies; defaults `main` (see [Project trunk](#project-trunk)) |
| `mergePolicy` | `"merge"` \| `"manual"` \| `"fast-forward"` | Project default for derived policy; defaults `manual` (see [Project merge policy](#project-merge-policy)) |
| `maxImplementingRuns` | int | how many work roots in this Project may hold an implementing slot at once; caps every implementing start, human or automatic; integer ≥ 1; defaults `1` (see [Work queue](#work-queue)) |
| `autonomous` | boolean? | absent until set; when true, creating an Effort with a `stakeholder` queues auto-plan at creation (see [Auto-plan queue](#auto-plan-queue)); `autonomous` governs only auto-plan at creation — auto-start of implementation applies in every Project |
| `labels` | `{ id, color, description? }[]`? | closed catalog of attachable labels; chip text is the kebab `id` (see [Project labels](#project-labels)) |
| `supportingDocs` | `{ vision?, codingStandards?, designSystem?, gateRubric?, verification? }`? | optional pointers to vision / coding standards / design system / gate rubric / verification docs (see [Project supporting docs](#project-supporting-docs)) |
| `runtime` | `{ build?, start?, readiness?, seed?, redeploy?, baseUrl? }`? | optional imperative runtime phase scripts (see [Project runtime](#project-runtime)) |

No `partOf`, no status, no model or needs-attention. Its `description.md` is a
short overview of the Project.

### Project supporting docs

A Project may point at up to five optional supporting documents — **vision**,
**coding standards**, **design system**, **gate rubric**, and **verification** — via the imperative
`supportingDocs` field. Each present key is a `SupportingDocRef`:

- `{ type: "attachment", name: string }` — basename already attached on the
  Project
- `{ type: "workspace", path: string }` — path relative to the Project
  `workspace` (no absolute paths, no `..`); the file must exist on disk at set
  time

Missing or unset keys mean that doc is absent. Agents resolve docs **only**
through `supportingDocs` (**consult-if-present**): no key or an unreadable
target → skip; never fail the workflow for a missing doc. Authoring guidance:
[issue-tracker-project-docs](skills/issue-tracker-project-docs/SKILL.md).

**Well-known attachment basenames** (skill default when choosing attachment
storage): `vision.md`, `coding-standards.md`, `design-system.md`,
`gate-rubric.md`, `verification.md`.

**CLI.**

```
issue project set <id> supportingDocs --doc vision|codingStandards|designSystem|gateRubric|verification \
  --attachment <name>|--workspace <path>
issue project set <id> supportingDocs --clear
issue project set <id> supportingDocs --clear --doc <key>
issue project get <id> supportingDocs
```

`get` prints JSON. `project view` and `summary` surface a `supportingDocs:`
line when the field is set. Must-exist checks run at set time only (attachment
already present; workspace file on disk under the Project workspace).

**`apply`.** Imperative-only — same class as `workspace` / `mergePolicy` /
`labels`. `apply` preserves `supportingDocs` and never reads or writes it from
the YAML doc.

**Doc roles.**

- `vision` — product direction the plan should align with.
- `codingStandards` — a specification the plan must honor when tree prose makes
  claims it governs.
- `designSystem` — UI guidelines and inspiration, not a verbatim plan spec.
  Adherence is enforced during implementation (implementor / design-system
  reviewer when the Task is UI-related) and by the runtime validator when
  the Story changes UI, not by plan-polish internal-consistency.
- `gateRubric` — exemption rubric for the gated autonomous flow. Lists only
  when the human does **not** need to be asked — **silence means ask**: a
  decision the rubric does not clearly exempt goes to the human; no rubric →
  both gates always apply. Use the section headings `## Outline does not need
  approval when` and `## Code does not need approval when`.
- `verification` — how implementors and verifiers validate changes in this
  Project (tests, runtime boot, browser checks, fixtures, and any
  project-specific verification steps).

**Consultation map.**

| Doc key | Who consults |
| --- | --- |
| `vision` | plan-polish check agents (shared bootstrap + internal-consistency cohesion), implementor bootstrap, runtime validator bootstrap |
| `codingStandards` | implementor, coding-standards reviewer; plan-polish internal-consistency when tree prose makes claims the doc governs |
| `designSystem` | implementor + design-system reviewer when the Task appears UI-related (judgment from prose + paths; no Task flag); runtime validator when the Story changes UI (same judgment) |
| `gateRubric` | auto-plan stakeholder |
| `verification` | implementor (self-check), runtime validator bootstrap |

`issue-tracker-plan` is absent from `vision` because the vision is read from
the seat that answers, not the seat that asks ([Roles](#roles)); it is absent
from `verification` because planning does not run implementation verification
(`issue-tracker-plan` bootstrap consults `codingStandards` only).

Agents load these at bootstrap; coordinators do not pass doc paths in Task
prompts.

**Subsystem vision docs (convention only).** Per-subsystem vision docs are
ordinary Project **attachments**, not additional `supportingDocs` keys. The
`supportingDocs` schema stays `{ vision?, codingStandards?, designSystem?, gateRubric?, verification? }`
— no schema or CLI change. Index them from the main vision doc (the
`supportingDocs.vision` target) under a `## Subsystem reference` section.
Each entry is a markdown list item:

```
- <subsystem name> — <attachment:name> — <one-line scope>
```

Agents discover and consult a subsystem doc via the existing vision path:
read the vision doc, find a matching `## Subsystem reference` entry, then
Read that attachment.

Personas are the unit of vision, so a vision doc describes and justifies
persona interactions and the index is organized by surface. Machinery two
personas meet through two genuinely different surfaces is two docs; one
surface two personas share is one doc naming both; machinery no persona
touches is not vision material at all.

Silence inside a surface that already has governing vision is the
stakeholder's to judge. A persona-facing surface with no governing vision
at all is a structural gap only the product owner can close, because
closing it means authoring intent.

**Mission paragraph (convention only).** The main vision doc (the
`supportingDocs.vision` target) may include a `## Mission` section: one
short paragraph written for an agent audience, distilled from the rest of
the doc. `issue summary` surfaces it on the Project section as a
`Mission:` line (after `Workspace:` and before `supportingDocs:`). An
absent heading means the line is omitted — not an error.

### Project runtime

A Project may declare how its runtime is built, started, seeded, checked,
redeployed, and reached via the imperative `runtime` field. Each present key is
an optional non-empty string (typically a shell command or script body):

- `build`, `start`, `readiness`, `seed`, `redeploy`, `baseUrl`

Unknown phase names and empty strings are refused at the store boundary (clear
the phase instead of setting an empty string).

**CLI.**

```
issue project set <id> runtime --phase build|start|readiness|seed|redeploy|baseUrl --file <path|->
issue project set <id> runtime --clear
issue project set <id> runtime --clear --phase <name>
issue project get <id> runtime
```

`get` prints JSON. `project view` and `summary` surface a `runtime:` line listing
which phases are set (names only). The Project API read payload includes
`runtime`; the existing Project update path accepts it through the same store
operation the CLI uses.

**`apply`.** Imperative-only — same class as `supportingDocs`. `apply`
preserves `runtime` and never reads or writes it from the YAML doc.

### Project secrets

Each Project may store runtime secrets outside the repo and tracker store in
one owner-only JSON file at `~/.config/issue-tracker/secrets/<projectId>.json`
(directory mode `0700`, file mode `0600`). Keys must match
`^[A-Z_][A-Z0-9_]*$`. Secret **values** are written and injected at runtime;
no CLI output, API response, UI surface, comment, or log prints a value — only
key names are readable. The store refuses to read a file whose mode is wider
than `0600`.

**CLI.**

```
issue project set <id> secrets --key <KEY> --file <path|->
issue project set <id> secrets --key <KEY> --clear
issue project get <id> secrets
```

`get` prints key names only, one per line. `summary` surfaces a `secrets:`
line listing key names when any are set. There is no whole-field `--clear` for
`secrets`; remove keys individually with `--clear --key <KEY>`.

**`apply`.** Secrets live outside `issue.json`; `apply` never reads or writes
them.

### Project workspace

A Project's optional `workspace` is the absolute path to the local git checkout
its Efforts' work lands in. It is set with
`issue project set <projectId> workspace <path>` (cleared with `--clear`) and
surfaced on the Project node by both `issue project view` (a `workspace:`
line) and `issue summary` (a `Workspace:` line under the Project). Prefer
`issue project get <projectId> workspace` for a single-field read.

The field exists so the work loop's **repo-touching subagents** (git,
implementor, the code reviewers the review lead spawns for it, Story review,
and the runtime validator) know where to operate. The **model
discriminator** uses the same path for **read-only peeks** when scoring
verification difficulty (see [Model discriminator (read-only peek)](#model-discriminator-read-only-peek)).
The coordinator does no repo work and never needs a workspace. The contract
below is the single source of truth; the agent files (`agents/*.md`) and the work
skill point here rather than restating it.

**Resolution.** A repo-touching subagent reads its own bootstrap
`issue summary <id>` output — never a value inlined in its Task prompt (a
coordinator must not pass one, but if one leaks in, ignore it). From that output:

- the workspace is the `Workspace:` line under the Project;
- the project id is the id on the `Project: <id> — <title>` line (used to build
  workspace-related attention messages).

**Summary `Workspace:` line.** `issue summary` prints at most one `Workspace:`
line under the Project. For a Story or Task target, a live Story worktree
(`worktreePath` set and the directory exists) is printed; otherwise the Project
`workspace` when set; otherwise the line is omitted. For an Effort, the line is the Project
`workspace` when set, and omitted when unset. For a Review target, a live checkout
recorded on the review is printed when `worktreePath` is set and that directory
exists. Otherwise a live Story worktree is printed when the review has a Story.
Otherwise the Project `workspace` when set; otherwise the line is omitted.
`issue summary` on a Review prints that Review after its Story's chain. When
the Story lives in an Effort, the Effort is printed after the Project.

**Use as cwd.** Run **every** repo command — git, builds, tests, and any
file-edit / diff-inspection — with the workspace path as the shell working
directory (pass it as the tool's `working_directory`, or `cd` into it first);
never rely on the ambient cwd for repo work. The `issue` CLI is exempt: it
resolves its issues dir from its own install location, so it works from any cwd —
keep invoking it as-is.

**Unset → escalate, never fall back.** If `issue summary` prints no `Workspace:`
line, do **not** touch any repo. Raise
`issue root set <rootId> needsAttention true --reason "Project workspace unset — set it with 'issue project set <projectId> workspace <path>'"`
(substituting the ids) and stop. Attention always lands on the **work root**:
a Project carries no needs-attention fields, so it is never the target.

**Coordinator preflight.** Because the missing-workspace failure otherwise only
surfaces once a repo subagent is spawned, the work-loop coordinator checks for
the `Workspace:` line up front (in Setup) and hands back to the user before
spawning anything if it is absent.

### One active implementing run per work root

Creating an anchored channel session archives the non-archived sessions already
on that issue and channel. A busy predecessor refuses the creation with HTTP
`409` before anything is written. A session is busy while it has a live run or
a starting one: from when a start is claimed until that run settles. On the
`implementing` channel this is the work-root lock. The response extends the
usual `{ error }` body with `holderIssueId` and `holderIssueTitle` so a client
can name the holder and link to its channel without a second request. The check
lives in `createIssueChannelSession`
(`app/server/services/conversations.ts`) so every caller obeys it. A session
created with a first prompt is claimed in that same step, so two overlapping
starts on one work root leave one session and the second gets the `409`.

A busy conversation cannot be archived. Every conversation archive goes through
`archiveIdleConversation` (`app/server/services/conversations.ts`), which
refuses a busy one; each caller decides what the refusal means.
`PATCH /api/conversations/:id` with `archived: true` on a busy conversation is
`409`, naming the live or starting run. `POST /api/conversations/:id/cancel`
responds once the cancelled run has settled, so an archive sent after it
succeeds.

Each branch has its own git worktree, so implementing loops on different work
roots in the same Project no longer collide on checkouts, branches, or commits.
What must not be shared is a single work root — the branch and checkout bound to
it. Idle or archived sessions do not hold the lock.

### Auto-plan queue

`autonomous` (boolean, optional) on a Project opts that Project into auto-plan at Effort creation. Absent means false. Set and read it with `issue project get|set <id> autonomous true|false`. The Project settings overview shows it as a toggle labelled **Autonomous**. Only creation triggers auto-plan: creating an Effort with a `stakeholder` in an `autonomous` Project queues planning; setting `stakeholder` on an existing Effort never does.

`planQueuedAt` (ISO string, optional) in `effort.json` records that the Effort is waiting for the launcher to start auto-plan. It is system-written.

**Enqueue.** `issue effort add --stakeholder <pin>` and `POST /api/issues` with `kind: "effort"` and `stakeholder` set an Effort's `stakeholder` at creation; the value must be an available model pin (validated via `assertWritablePin`). In the same write as Effort creation, when the new Effort carries a `stakeholder` and non-blank idea text and its Project's `autonomous` is true, `effort.json` stores `planQueuedAt` with the current time. An Effort with no idea text is not queued.

**Launcher.** At the start of each launcher pass (before the per-Project work-root drain from [Work queue](#work-queue)), the server drains Efforts carrying `planQueuedAt` and a `stakeholder` across all Projects, oldest first, with no cap. Each starts through `startEffortPlanningSession` with no brief ([Effort planning sessions](#effort-planning-sessions)), and `planQueuedAt` is then removed from `effort.json`. On failure the field is removed and the launcher posts `Auto-plan failed to start: <message>` (role `launcher`) on the Effort through the service layer, so the human can start planning from the button. A malformed `effort.json` is logged and skipped.

### Outline channels

An Effort offers three channels under its Effort id: `planning` for planner sessions, `decomposition` for decomposer, reconciler, polish, check, and describer sessions, and `mockups` for the mockup author. Each outline session stores its `outlineRole` (`planner`, `decomposer`, `reconcile`, `reconciler`, `polish`, `check`, `describer`, or `mockup-author`) on its conversation meta. A `planner` session runs on `planning`, a `mockup-author` session runs on `mockups`, and every other role runs on `decomposition`. A `decomposition` or `mockups` session always has an `outlineRole`. The Effort page reaches them through its stages ([Effort page](#effort-page)): the Outline stage's Conversations, and the Work root stage's Conversations. Each entry names its role: Planner, Decomposer, Reconcile, Reconciler, Plan polish, Outline check, or Describer; a mockup-author session is named Mockup author. The server does not start `outlineRole` `reconcile`; a session that already stores that role still lists as Reconcile. A planning session with no stored role is shown as Planner. `POST /api/channel-sessions` includes `outlineRole` on an outline session and omits it otherwise.

An Effort allows one live run across its three channels. A start on any of them while a session on another is busy is refused with the same `409` `conflict` as a busy predecessor. Its `error` names the busy channel, and the body carries `holderIssueId` and `holderIssueTitle` (the Effort's title). A prompt that would start a turn on an idle outline session is refused the same way. That check and the start claim happen in one write step, so a start on another channel sees this turn as busy. A prompt to a session with a live run steers it as usual.

The two shaping decomposers of a decomposition or [derive](#derive) with a [second proposal](#decompose-and-placement) are the one exception. Both sessions stay open on `decomposition`, they may run at once, and a prompt starts a turn on either while the other runs. Every other start on the Effort's channels is refused while either is busy.

Unless a planning start names a `model`, the planner model is the built-in pin `claude-opus-5-5-thinking-high` when the Effort's `stakeholder` contains `opus`, and the built-in pin `cursor-grok-4.7` otherwise (including an Effort with no `stakeholder`). Reconciler, polish, describer, and check sessions use that rule. Decompose, Redecompose, Update, and Derive use `decomposerModels().primary` (`app/server/services/decomposer-models.ts`): the stored primary decomposer pin, or the built-in pin `claude-opus-5-5-thinking-high` when that slot is unset. A second proposal's decomposer uses `decomposerModels().secondary`: the stored secondary decomposer pin, or the built-in pin `gemini-4-neon-high` when that slot is unset.

### Effort planning sessions

`POST /api/issues/:id/planning/sessions` on an Effort id takes optional `brief` and `model`; any other field is refused. `model` (an available model pin) replaces the planner model for a run the human drives; it is a `409` `conflict` on a grill of an Effort with a `stakeholder`, which runs on the stakeholder's model. With no `stakeholder`, the **Plan…** dialog shows a **Planner model** field, and the follow-up brief dialog always does. Its **Default planner** entry sends no `model`. The handler calls `startEffortPlanningSession` (`app/server/services/effort-planning-session.ts`), which starts a session with `outlineRole` `planner` on the Effort's `planning` channel, titled `Plan <effort title>`. Every first prompt states `Effort`, `Decomposition gate`, `Execution gate`, `Code approval required`, `Merge base`, `Merge policy`, and `Out of band`; a setting the Effort does not store is `unset`.

- **Without `brief`** the session grills the idea and saves outline version 1 with `issue effort outline set`. An Effort that already has a saved version is `409` `conflict`. When the Effort has a `stakeholder`, the session runs as role `issue-tracker-auto-plan-stakeholder` and its first prompt states `Stakeholder model` after `Effort`; otherwise it runs as role `issue-tracker-planner`. When `stakeholder` is set, the conversation model is the stakeholder when that is an available pin, or the pin a retired built-in stakeholder's chain ends at when that pin is available; any other stakeholder value is refused (through the auto-plan failure comment when started from the auto-plan queue).
- **With `brief`** the session is a follow-up running as role `issue-tracker-planner`. A blank `brief`, or an Effort with no saved version, is an error. The first prompt adds `Version` (the latest saved version) after `Effort`, then `Brief` last. **New session from a brief…** in the Outline stage's Conversations opens this brief dialog; on a phone, that dialog keeps its title on screen.

A follow-up, and a grill on an Effort with no `stakeholder`, take the planner model rule above. The start archives each idle session on that channel, and an archived session stays listed read-only. A Project with no workspace is an error. The response is `201` `{ id, title, model }`. A follow-up saves later versions with `issue effort outline set` and does not conclude. The grill concludes the Effort after it saves outline version 1 ([Conclude](#conclude)).

**Write outline from code.** `POST /api/issues/:effortId/outline/describe` with `{}` calls `startDescriber` (`app/server/services/effort-describer.ts`) and answers `201` `{ sessionId }`. It starts a session as role `issue-tracker-describer` (`outlineRole` `describer`) on the Effort's `decomposition` channel, titled `Describe <effort title>`, on the outline planner model rule above. Its first prompt states `Effort`. There is no grill. The describer writes the outline from the Effort's work roots, Stories, and Tasks, saves it as version 1 with `issue effort outline set`, and stamps every Story and Task in those roots `coversOutlineVersion` 1, so a later outline version shows the roots behind. `# Background` describes the codebase without the work and the shortcoming it addresses; `# Implementation` describes what the work roots implement. A body with any field, an Effort with no work root, or a Project with no workspace is an error; an Effort that already has an outline, or a busy session on any of its outline channels, is `409` `conflict`; an id that is not an Effort is `404`. The Outline stage offers **Write outline from code** only while the Effort has a work root and no outline, and nothing on its outline channels is live.

A mockup round in an Effort planning session takes the Effort id as both its issue and its outline id. `npm run mockup-promote -- --mode chosen` onto an Effort stores the chosen captures and live bundle in the Effort's `outline/` directory under their exact names; the live bundle is a replay bundle packed from the planning scratch, so the Effort's Storybook can restore it. It prints no embed lines, since that directory has no attachments route.

`issue summary <effortId>` and the `issue_read` `summary` operation print the Project section, then `Effort: <id> — <title>`. `Workspace:` is the Project workspace.

A Story's follow-up action (the review page's follow-up control and the Story overview toolbar) creates a new Effort in the Story's Project.

### Decompose and placement

**Ready to decompose** is true when the Effort has `concludedAt`, `outOfBand` is not true, it has a saved outline, and either it has no work root yet or no work root is [active](#derived-terms) (each is merged, archived, or superseded) and the latest outline version is newer than the newest `coversOutlineVersion` in each root. An archived work root that holds no Story, such as the work root of a discarded decomposition, is left out of these checks, so an Effort whose only work roots are such roots has no work root for them. It surfaces as the Work root stage's **Decompose…** wait with no root, and **Redecompose…** in the closed-roots case, where the decomposer starts From the newest version any of those roots covers. With `outOfBand` set, the Work root stage reads skipped, Out of band; turning `outOfBand` off makes the Effort ready to decompose.

`POST /api/issues/:effortId/outline/decompose` with optional `from`, `shapeGate`, and `secondProposal` starts a decomposition at the latest outline version. `from`, when present, is a positive integer less than that version. `shapeGate` is `on` or `off` and defaults to `off`. `secondProposal` is a boolean that defaults to `false`; `true` asks for a second proposal (below) and is refused (`400`) with the gate `off`. A body with any other field, or a Project with no workspace, is an error. With no work root the decomposer runs in `decompose` mode; a `from` then is an error. With work roots it is a Redecompose (below). The **Decompose** control posts this route; it reads the execution gate **Plan…** stored.

A decomposition runs in two steps on a work root that already exists ([Shape proposals](#shape-proposals)). One serialized write creates the empty work root: its id is the Effort's next work root name with the primary decomposer model's family, or with no family when the decomposition asks for a second proposal (see **Work root** under [Kinds](#kinds)), it is stamped with the Effort's `mergeBase` and `mergePolicy`, it stores `createdByDecomposition`, and the Effort's `workRootCount` is stored at that id's number. The decomposer session then starts and is recorded as the `primary` slot's decomposer with `assignShapingSession`. The `from` and Redecompose refusals, a stored placement chain, and a busy session on any of the Effort's outline channels are checked in the creating write, so a refused start creates no work root. A session that cannot be created after that write, such as one that lost a race for the channel, leaves the work root archived.

The decomposer session runs as role `issue-tracker-decomposer` (`outlineRole` `decomposer`); its first prompt states `Mode` (`decompose`), `Effort`, `Version`, `Root` (the work root it shapes), `Shape gate`, `Slot` (`primary`), and `Execution gate`; its title is `Decompose <effort title>`. The prompt's execution gate is `on` when the stored gate is `true`, `off` when it is `false`, and, when it is `auto`, `on` when `codeApprovalRequired` is true and `off` otherwise. The decomposer shapes from the outline and saves a proposal in its slot with that shape gate. With the gate `off`, that save applies it and the same run fills Tasks under the applied Stories, then polishes and releases. With the gate `on`, the save stores the proposal and the decomposer ends its turn; Approve's fill turn tells it to add Tasks under the applied Stories, then polish and release. A failed or cancelled run leaves the work root in place and the Effort Decomposing; [Discard](#shape-proposals) archives the work root, and the Effort then reads as it does once that root is archived. The response is `201` `{ id, title, model }`. The decomposer does not queue the new root; plan-polish's [release](#plan-release) is what queues it.

**Second proposal.** With `secondProposal`, the secondary decomposer shapes the same work root beside the primary. Its session runs on the Effort's `decomposition` channel on the secondary decomposer model, carries the same title, and is recorded as the `secondary` slot's decomposer; its first prompt is the primary's with `Slot` `secondary`. The primary's session stays open beside it (see [Outline channels](#outline-channels)). Both sessions are created and recorded before either turn starts, and a session that cannot be created leaves the work root archived with no decomposer running. The primary's turn starts first. A secondary turn that does not start leaves the work root and the primary's run in place, and the `secondary` slot reads `failed` with that reason. The response is the primary's session. [Approve](#shape-proposals) of either slot is allowed while the other slot's decomposer runs, and cancels it.

**Effort placement.** `placeOutline(effortId, rootId, { action })` (`app/server/services/effort-placement.ts`) places an Effort's latest outline version on its work from one of its work roots and resolves to `{ sessionId }`. `POST /api/issues/:effortId/roots/:rootId/update`, `/reconcile`, `/polish`, and `/redecompose` call it and answer `201` `{ sessionId }`. `/reconcile` and `/polish` take `{}`; `/update` and `/redecompose` take optional `shapeGate` (`on` or `off`, default `off`), and `/redecompose` also takes `secondProposal` as the decompose route does. An Update has one proposal, so `secondProposal` on `/update` is refused as any other field is. A body with any other field, a root that is not a work root of that Effort, an Effort with no outline, or a Project with no workspace is an error; `/redecompose` on an id that is not an Effort is `404`. **Update**, **Reconcile only**, and **Polish only** need that root unarchived, unmerged, and [behind](#derived-state), and refuse it while it is [superseded](#superseded-work-roots). They also refuse it with a `409` `conflict` (`reason` `coordinator-running`) while it has a live or starting coordinator run, including a run held by another process via its run-live marker; a refused start stores no chain. Redecompose has no such refusal. They store the chain on the Effort as `placementChain` in `effort.json` and run it through release with the Effort's gates. Update starts at the decomposer in update mode, then the reconciler, then polish. Reconcile only starts at the reconciler, then polish. Polish only starts at polish. The chain's `from` is the oldest `coversOutlineVersion` among the root's open Stories, omitted when one of them has none; `version` is the latest outline version at the start. When each step's run ends `finished`, the server advances `step` and starts the next role; when polish finishes, the server releases the root with the Effort's current gate settings, including when the root already has `releasedAt`, then clears the chain. Any other ending clears the chain and leaves stamps unchanged. A save during the chain does not move `version`. An Update's chain stores its `shapeGate`, and its decomposer session is recorded as the work root's `primary` slot decomposer with `assignShapingSession`. While that slot holds a ready proposal, the decomposer's finished run leaves the chain on the decomposer step, so the reconciler, polish, and release wait behind [Approve](#shape-proposals); the chain advances when the fill run Approve starts in that session finishes. With the gate `off`, or when the Update adds no Story, it advances when the single run finishes, and a slot that run left with no proposal is emptied. **Redecompose** needs every work root of the Effort merged, archived, or superseded, and the latest outline version newer than the newest `coversOutlineVersion` in each root. It creates a new work root in the same Effort and starts a decompose-mode decomposer on it, as the decompose route does. Sessions run on the Effort's `decomposition` channel as roles `issue-tracker-decomposer`, `issue-tracker-reconciler`, and `issue-tracker-polish`, titled `Update <effort title>`, `Reconcile <effort title>`, `Polish <effort title>`, and `Decompose <effort title>`. Each first prompt carries only the session's arguments: `Effort`, `Version`, and `Root` for Update, Reconcile only, and polish (with `Mode`, `Shape gate`, and `Slot` (`primary`) on Update, `From` on polish when the chain has one, and `Story` on a review-driven reconciler). The Redecompose prompt states `Mode` (`decompose`), `Effort`, `Version`, `From` when any root covers a version (the newest such version), `Previous root` (the root it was started from), `Root`, `Shape gate`, `Slot`, and `Execution gate` resolved from the Effort's `executionGate` and `codeApprovalRequired`. A Redecompose with `secondProposal` starts the secondary decomposer beside it, as Decompose does. A stored chain, or a busy session on any of the Effort's outline channels, is `409` `conflict`; while a chain is stored, a decompose-mode start is refused the same way.

A decomposer in `update` mode takes `Mode` (`update`), `Effort`, `Version`, `Root`, `Shape gate`, and `Slot`. It reads the root's whole subtree and diffs the outline from each issue's own `coversOutlineVersion` through `Version`. It targets that existing work root, which is not renamed. When the change adds Stories, it saves a proposal in its slot with that shape gate holding only those Stories; an Update that adds no Story saves no proposal and goes straight to fill. With the gate `off` the save applies it and the same run fills; with the gate `on` the decomposer ends its turn at the save, and Approve's fill turn tells it to fill and finish the update. The fill adds Tasks under the new Stories and under existing Stories, stamps the new work at `Version`, and leaves existing Story descriptions unchanged. A Task that is not `done` and whose scope the diff changes is rewritten in place and stamped at `Version`. A change to, or removal of, what a `done` Task built is a new Task. Where the diff removes scope, a `todo` Task is archived, an `in-progress` Task is rewritten to leave the working tree without it, and an unmerged Story whose whole scope is removed is archived unless a Story with a `branchName` is stacked on it. The run raises no `needsAttention` and clears one whose reason `Version` answers (`agents/_issue-tracker-decomposer-update.md`).

**Roles.** The review tasker creates review-driven Tasks with thread links and stamps those Tasks at the settled outline version; it edits nothing. A decomposer in `decompose` mode shapes and fills the one work root its start created and stamps its Stories and Tasks at its Version; it edits nothing. When the prompt names `From`, that root covers the diff from that version through Version; otherwise it covers the outline version. A decomposer in `update` mode proposes the Stories the outline change adds to an existing root, creates Tasks under them and its existing Stories, rewrites the open Tasks the change alters, archives the unstarted work it removes, and stamps that work at its Version. A decomposer in `derive` mode shapes its source's finished change into the derived work root its start minted, copies the source's unfinished chains onto it, and fills that root as [Derive](#derive) **Shaping** says; it edits nothing outside that root. The reconciler creates nothing; it edits open Story descriptions and restamps the issues it refreshes at its Version. An issue already stamped at a run's Version covers its part of the outline diff. No run hands another a list of Tasks it already created. When an amended review submission becomes `done`, review-driven draft publish starts the reconciler on the Effort's `decomposition` channel at the settled version with that review's Story; plan polish does not run.

<a id="derive"></a>

### Derive

`issue root derive <sourceRootId> [--shape-gate on|off] [--second-proposal]` creates an empty derived work root from its Effort's active work root, supersedes that source, and starts the decomposer shaping it. `POST /api/issues/:effortId/roots/:rootId/derive` with optional `shapeGate` and `secondProposal` is the same operation (`deriveWorkRoot` in `app/server/services/derive-work-root.ts`) and answers `201` `{ id, retainedWorktrees }`. The CLI prints the new id, then `  retained worktree for <storyId> at <path>` for each source worktree retained (below). `shapeGate` is `on` or `off` and defaults to `on`. `secondProposal` is a boolean that defaults to `false`; `true` asks for a [second proposal](#decompose-and-placement) and is refused (`400`) with the gate `off`. A body with any other field, a root that is not a work root of that Effort, or a Project with no workspace is an error; an id that is not an Effort is `404`.

The refusals are the same on both, each a `409` `conflict` whose error names the reason:

- The source must be active: unarchived (`reason` `archived`), unmerged (`merged`), and not superseded (the [superseded refusal](#superseded-work-roots)).
- The source must hold at least one finished unmerged Story (`no-finished-story`). A Story is finished when it has Tasks and every one is done, whatever its pull request or review state.
- The source's coordinator run is live or starting (`coordinator-running`).
- Any of the Effort's outline channels is busy. The error names the busy channel.
- A placement chain is stored on the Effort.

A run counts as live when its run-live marker is live, so the CLI refuses a run the server holds.

One serialized write does all of this:

- The new work root is stored with `source` set to the source's id, `createdByDecomposition`, the source's stored `mergeBase` and `mergePolicy`, and the id the tracker assigns: with the primary decomposer model's family, or with no family when the derive asks for a second proposal (see **Work root** under [Kinds](#kinds)). The Effort's `workRootCount` is stored at that id's number.
- The source leaves the work queue: its work-queue fields are cleared, and `startRequestedAt` is dropped on its `not-started` Stories.
- The source's idle coordinator sessions are archived. With its queue fields cleared, the source holds no implementing slot.

The tracker leaves the source's branches and pull requests as they are. The derived work root reads the source's code from those branches, which every checkout of the Project shares, so the source needs no worktree. Once the primary decomposer starts, each source Story that records a `worktreePath` gets the automatic removal `issue remove` attempts (never `--discard`): its checkout and build output are deleted and its `worktreePath` cleared, while its branch stays. A checkout with uncommitted changes, unpushed commits, or a lock stays on disk; `retainedWorktrees` lists each one as `{ id, path }`. Any other removal failure is logged and leaves the derive in place. A derive whose decomposer does not start removes nothing. When the source becomes active again because its derived work root is archived, `issue story worktree attach <storyId>` checks a removed Story's branch out again.

The derived work root covers the source's unmerged Stories on top of what has already merged. Once the write commits, the decomposer that shapes it starts as a decomposition's does ([Decompose and placement](#decompose-and-placement)): on the Effort's `decomposition` channel, on the primary decomposer model, recorded as the `primary` slot's decomposer, and with a second proposal the secondary decomposer beside it on the secondary model, recorded as the `secondary` slot's. A session that cannot be created, or a primary turn that does not start, leaves the derived work root archived, which ends the supersession. The session title is `Derive <effort title>` and it runs as role `issue-tracker-decomposer`. Its first prompt states `Mode` (`derive`), `Effort`, `Version` when the shaped Stories cover one (below), `Root` (the derived work root), `Source`, `Shape gate`, `Slot`, and `Execution gate` resolved from the Effort's `executionGate` and `codeApprovalRequired`. Approve's fill turn is the decompose one: fill, then polish and release.

**Coverage.** The derived work root's shaped Stories, and the Tasks fill adds under them, cover the oldest outline version any of the source's finished unmerged Stories covers; that is the prompt's `Version`. When one of those Stories covers none, the shaped Stories cover none and the prompt states no `Version`. Copied Stories keep their own stamps ([Shape proposals](#shape-proposals)). The derived work root is therefore [behind](#derived-terms) exactly when its source was, and its Update is offered once its plan is final, as on any work root.

**Shaping.** A decomposer in `derive` mode reads the code of the source's finished unmerged Stories, each Story's diff from its `mergeBaseRef` to its branch, and shapes that change for review and landing by the criteria in `agents/_issue-tracker-decomposer-derive.md`. The shape accounts for all of the finished change, incidental changes included; the tracker applies the proposal as written. With no [left-out](#shape-proposals) statement, the shape carries the whole change; when it deliberately omits something, the proposal's `leftOut` names it in plain words. The proposal places each of the source's unfinished chains as a copied chain and leaves the copies otherwise unchanged. In fill, the decomposer adds Tasks under the shaped Stories, stamped to match them (cleared when the prompt states no `Version`), and deletes each copied Task whose work the source's finished code already contains. With the gate `off`, fill runs in the same pass as the save; with it `on`, fill is Approve's turn. Polish and release follow fill as for a decomposition.

**Implementing from a source.** A derived work root uses its source as prior art under its own effective merge policy:

- **Summary lineage** — `issue summary` names the source work root and any copied-from Story (see [`summary`](#global-ops)).
- **Implementor** — `agents/_issue-tracker-implementor-from-source.md` (loaded from `agents/_issue-tracker-implementor-implement.md` when `Source:` is present).
- **Spec review and validation** — `agents/issue-tracker-story-review.md` and `agents/issue-tracker-runtime-validator.md` judge against this Story's and its Tasks' descriptions, not the source.
- **Merge policy** — the coordinator (`skills/issue-tracker-work/SKILL.md`) works a derived work root under [Project merge policy](#project-merge-policy) like any other work root: under `manual`, it builds the first Story of each stack and waits for Start on the next, review Tasks appended to that Story resume there, and later Stories start from the diverged branch; under `merge` and `fast-forward`, each Story lands before the next one starts.

<a id="shape-proposals"></a>

### Shape proposals

A shape proposal is a work root's Stories, with descriptions and stack order, and no Tasks; on a derived work root it can also place copied chains of the source's unfinished Stories and carry a left-out statement. A work root has two proposal slots, `primary` and `secondary`. Each slot holds at most one proposal, and records the decomposer conversation that shapes it (`app/server/services/work-root-proposals.ts`). A slot is stored at `roots/<rootId>/proposals/<slot>.json`. A start that launches a slot's decomposer records it with `assignShapingSession`, which drops whatever that slot stored.

The document names the work root and lists its Stories flat, in stack order, with the fork written on the Story:

```yaml
root: <rootId>
leftOut: <prose>
children:
  - { kind: story, id: <id>, title: <title>, description: <markdown>, stackedOn: <id> }
  - { kind: story, copyOf: <sourceStoryId>, stackedOn: <id> }
```

`root` is the target work root; a document does not name a new work root id. It holds at least one Story. `leftOut` may be present; any other key is an error. An entry with `copyOf` is a copied chain; any other entry is a shaped Story. A shaped Story's id is kebab-case, unique in the document, and new to the store. Each shaped Story has a `description`; `stackedOn` is optional and names an earlier shaped Story of the document or a Story already in the work root.

**Left out.** `leftOut` is optional prose naming what the derived work root leaves out of its source's change. Without it, the proposal carries the whole change. When it is present, the apply that creates the proposal's Stories stores it on the work root (`issue root get <id> leftOut`): a gate-`off` save, or Approve. A later apply that carries a statement replaces the stored one. It is refused (`400`) when the work root has no `source`.

**Copied chains.** On a derived work root, an entry `{ kind: story, copyOf, stackedOn }` names the lowest Story of an unfinished chain in the source (`app/server/services/copied-stories.ts`). A Story is unfinished when it is unarchived, unmerged, and not finished (see [Derive](#derive)), including one partly built or with no Tasks. The chain is that Story and every unfinished Story stacked above it in the source, transitively. `stackedOn` is required and follows the shaped-Story rule. The entry is refused (`400`) when the work root has no `source`, when `copyOf` is not an unfinished Story of the source, when it is stacked on another unfinished Story of the source (the error names it), and when two entries name the same Story.

Applying the proposal copies each chain onto the work root; the source keeps its own Stories. Each copy takes a new id, the source id or its first free `-<n>` suffix (`s2` becomes `s2-2`). A Story copy carries the title, description, labels, attachments, and `coversOutlineVersion`, and stores `copiedFrom` with the source Story's id (`issue story get <id> copiedFrom`). Each of its unarchived Tasks is copied with its title, description, `model`, `judgment`, `verificationDifficulty`, and `coversOutlineVersion`, as `todo` with no commits. Nothing else is copied: a copy has no branch, pull request, review verdict, review record, comments, or flags. Copies keep their order and stacking among themselves, and the copy of `copyOf` is stacked on `stackedOn`.

**Save.** `issue root proposal set <rootId> --slot <slot> --file <path> --shape-gate on|off` (`--file -` reads stdin) and `PUT /api/issues/:rootId/proposals/:slot` with `{ proposal, shapeGate }` are the same serialized write. The slot and the gate are required.

- Gate `on`: the proposal replaces whatever the slot stored and the slot keeps its decomposer conversation. The response is `{ shapeGate: "on", slot }` with the slot's view; the CLI prints `<slot>: ready`.
- Gate `off`: the same write creates the proposal's Stories under the work root: each shaped Story with no Tasks, stamped `coversOutlineVersion` at the Effort's latest outline version (on a derived work root, outside an Update, at the version [Derive](#derive) **Coverage** names), and each copied chain as above. When the proposal carries `leftOut`, that write stores it on the work root. It leaves the slot empty and, when the slot recorded a decomposer conversation, records it in `proposals/fill.json` so the work root stays **Shaping** while that run fills. The response is `{ shapeGate: "off", created }` with the new Story ids; the CLI prints `created: <n> (<ids>)`.

The refusals are the same on both. An invalid document or body is `400`. An archived work root is `409` `conflict` with `reason` `archived`, and a superseded work root is the [superseded refusal](#superseded-work-roots). An Update has one proposal: while an Update's [placement chain](#decompose-and-placement) is stored for the work root, a save to the `secondary` slot, or recording a decomposer on it, is `409` `conflict` with `reason` `update`.

**View.** `issue root proposal view <rootId> [--slot <slot>]` prints each slot as a YAML document, separated by `---`; without `--slot` it prints every slot. `GET /api/issues/:rootId/proposals` answers `{ slots }` with every slot, and `GET /api/issues/:rootId/proposals/:slot` answers one. A slot's view carries `slot`, `state`, and `conversationId` when the slot records a decomposer. The states are:

- `empty` — the slot holds nothing.
- `shaping` — no proposal is stored and the slot's decomposer run has not ended: its run-live marker is live, or no turn of it has ended yet.
- `ready` — a proposal is stored. The view carries `proposal` and `savedAt`.
- `failed` — the slot's decomposer run ended without a ready proposal. The view carries that run's `lastTurn`.

On `GET /api/issues/:rootId/proposals`, each non-`empty` slot also carries `model` (its decomposer conversation's model, or that slot's configured decomposer model when no conversation is recorded). That stored value is the slot's model label: the pin id, or a legacy catalog id kept as stored. The shape gate's slot tabs and the Approve confirmation that names the other decomposer show that id, and a retired built-in id includes `-> <successor>`, so two pins on one base model read apart. Each `ready` slot carries `stack` (the work root's unarchived Stories once that proposal is applied, in stack order, worked out from the writes Approve would commit, via `viewProposalStacks`), and any slot whose decomposer is `shaping` or has a live run carries `running` (`role`, `startedAt`, `activity`). Each `stack` entry has `id` and `title`, and `origin` `existing` for a Story the work root already holds or `proposed` for one the proposal creates. A `proposed` entry carries `description`, and a copy carries `copiedFrom` with the description its source Story has. A proposal those writes refuse fails the read the same way.

A superseded work root's slots stay readable.

**Approve.** `issue root proposal approve <rootId> [--slot <slot>]` and `POST /api/issues/:rootId/proposals/approve` with `{ slot? }` apply a ready proposal (`approveProposal` in `app/server/services/shape-gate.ts`). Without a slot, the one ready slot is approved; when two are ready the slot is required (`400`). One serialized write:

- renames the work root when its id has no model family (see below);
- creates the proposal's Stories under the work root, as a gate-`off` save does;
- empties every slot, records the approved slot's decomposer conversation in `proposals/fill.json` when present, and archives each other slot's decomposer conversation after cancelling its run.

Approve then sends the approved slot's decomposer conversation a fill turn that states the work root's id. On the target of an Update, the fill turn tells the decomposer to finish the update rather than polish and release, and the work root is not renamed. The response is `{ id }` and the CLI prints the id; both are the work root's id after any rename. A slot that records no conversation gets no fill turn.

Approve is refused when the slot is not ready (`409` `conflict` with `reason` `not-ready`), when the work root is archived (`reason` `archived`) or superseded (the [superseded refusal](#superseded-work-roots)), and when another process holds a run it would cancel (`reason` `decomposer-running`). A fill turn that does not start leaves the write committed, and the error says so.

**The rename.** When the work root's id is `<effortId>-<X>`, with no model family, and the work root holds no Stories, Approve renames it to `<effortId>-<X>-<Y>` before it applies the proposal, in the same write. Y is the family of the model that shaped the approved slot: its decomposer conversation's model, or that slot's configured decomposer model when the slot records no conversation. The family is read from that model's base model as at create (see **Work root** under [Kinds](#kinds)). An id that already has a family is unchanged.

The rename moves the work root's directory with everything in it, and repoints what stored the old id: another work root's `source`, the Effort's placement chain, and the conversations anchored on the work root. The Effort's ask is derived, so it names the new id. Transcripts and delegation records are history and keep the old id. The old id is not an alias: it resolves to nothing, and the Effort's `workRootCount` keeps its number from being given out again. This is the only id change in the store (`app/server/services/rename-work-root.ts`).

**Discard.** `issue root proposal discard <rootId>` and `POST /api/issues/:rootId/proposals/discard` (no body) drop every proposal (`discardProposals`). Every slot and `proposals/fill.json` are emptied, and each slot or fill decomposer conversation is archived after its run is cancelled. A placement chain stored for the work root is cleared. A work root that still stores `createdByDecomposition` and had no placement chain stored for it is then archived, with the usual archive cascade; any other work root, such as the target of an Update, stays in place. The response is `{ archived }`; the CLI prints `archived: <rootId>` or `discarded: <rootId>`. Discard is refused when another process holds a run it would cancel (`409` `decomposer-running`).

<a id="superseded-work-roots"></a>

### Superseded work roots

A [superseded](#derived-terms) work root stays readable, and every operation that works it is refused with one refusal (`refuseSupersededWorkRoot` in `app/server/services/superseded-work-root.ts`): a `409` `conflict` with `reason` `superseded` whose error names the work root's `activeWorkRoot`. The operations are:

- manual enqueue (`POST /api/issues/:id/queue`);
- implementing start: `createIssueChannelSession` on the `implementing` channel, which the launcher and the channel route both go through;
- Story start (`issue story start`, `POST /api/issues/:id/start`), push (`issue push`, `POST /api/issues/:id/push`), and merge (`issue merge`, `POST /api/issues/:id/merge`) of a Story on that work root;
- review start: a new review of such a Story, and a code reviewer run on its review;
- Update, Reconcile only, and Polish only;
- [derive](#derive);
- saving and approving a [shape proposal](#shape-proposals).

A superseded work root holds no implementing slot. Before it starts a Story, the coordinator (`issue-tracker-work`) reads `issue root get <rootId> superseded` and refuses the same way, naming `activeWorkRoot`.

Host reconcile still records a superseded work root's Stories as merged, and the tracker does not close its pull requests. Review runs only on the active work root, so the reconcile or update that follows an outline amendment runs on that work root.

**Landing.** A write that merges a work root's last unmerged Story lands that work root: `issue merge`, `issue story set <storyId> merged true`, and host reconcile alike. The same serialized write archives every superseded work root along the landed work root's `source` chain, each with its Stories and Tasks, as setting `archived` true on it would. A superseded work root lands the same way: once its last Story is recorded merged (host reconcile still reads its Stories), it is merged rather than superseded, and its own sources are archived. Its derived work root stays active and unchanged.

Every Effort check that skips an archived work root skips a superseded one too: ready to decompose, the Effort's `merged`, behind, the current work root (the active one), and the Cockpit's flow lists, which leave out a superseded work root and its Stories.

Archiving a derived work root ends supersession; its source is active again, and nothing moves back onto the source. Unarchiving a derived work root supersedes its source again as the source stands: the source leaves the work queue (queue fields cleared and `startRequestedAt` dropped on its `not-started` Stories) and its idle coordinator sessions are archived, in the same serialized write as the unarchive. Unarchive is refused with a `409` `conflict` naming the reason when the source is archived (`reason` `archived`), merged (`merged`), superseded by another unarchived derived work root (the superseded refusal above), or has a live or starting coordinator run (`coordinator-running`, including a run held by another process via its run-live marker).

<a id="outline-check-holds"></a>

### Outline check holds

While a work root carries derived `outlineCheckStoryId` (one of its Stories has [`outlineCheckOpen`](#derived-terms)), coordination cannot start or resume on it. Every start and resume is refused with one refusal (`refuseWhileOutlineCheckOpen` in `app/server/services/outline-check-hold.ts`): a `409` `conflict` with `reason` `outline-check-open`, `storyId` naming that Story, and the error `work root "<rootId>" is held by an open outline check on Story "<storyId>"`. The operations are:

- enqueue: manual enqueue (`POST /api/issues/:id/queue`) through `queueRefusal`, which checks the hold after plan-not-final and before already-queued. [Plan release](#plan-release) leaves a held root unqueued;
- Story start (`issue story start`, `POST /api/issues/:id/start`) and its queue stamping;
- implementing start: `createIssueChannelSession` on the `implementing` channel;
- [Unpark](#work-queue) (`POST /api/issues/:id/queue/resume`);
- a new turn on an idle `implementing` conversation (`POST /api/conversations/:id/messages`), the path the paused-root `Play` takes. Steering a live coordinator run is not refused;
- bringing in or resuming a coordinator from the server, which goes through the operations above.

The [launcher](#work-queue) skips a held queued root and leaves it queued. It starts that root on the first pass after the check settles. Settling a commit-sync check never starts or resumes coordination itself. A review's coordinator resumes after tasking, or after the reviewed-Story reconciler run ends, once that review's check is no longer open. While another Story's check still holds the root, that resume is refused and logged.

While coordination is already running, the coordinator (`issue-tracker-work`) reads the `outlineCheck` chip on a Story's `issue tree` line as not ready: it skips that Story when choosing the next Story and before Close a Story or story review, holds it on the waiting list, re-checks it between Stories, works ready sibling Stories, and ends the walk cleanly when no other Story is runnable.

The Effort lifecycle's Queue and Resume actions on the work root, in `root.actions` and on the Queue wait, carry the refusal as `disabled` (`{ reason, storyId, message }`) while the hold applies.

<a id="conclude"></a>

### Conclude

`issue effort conclude <effortId> --code-gate-verdict <gated|start>` ends planning on an Effort. `POST /api/issues/:effortId/conclude` with `{ verdict }` is the same write and returns `201` `{ concludedAt, sessionId? }`. `verdict` is `gated` or `start`. A body with any other field, or a verdict other than those two, is an error. One serialized write records `codeApprovalRequired` (`true` when the verdict is `gated`, `false` when it is `start`) and `concludedAt` on the Effort, and leaves the Effort unarchived. It refuses when the Effort is archived, already has `concludedAt`, has no saved outline, or has a live run on any of its outline channels. A live run is the existing `409` `conflict`, and the error names the busy channel.

When the Effort's `outOfBand` is true or its `decompositionGate` is true, conclude starts nothing. Otherwise, after the write commits, conclude starts the decomposition described in [Decompose and placement](#decompose-and-placement) at the latest saved outline version, with the shape gate `off` and the `codeApprovalRequired` just written. A placement already stored on the Effort, or any other failed start, leaves the write committed; the error says the Effort concluded and the decomposer did not start. A zero exit prints `concludedAt`, then the decomposer session id when one started.

<a id="plan-release"></a>

### Plan release

`issue release <rootId>` marks a work root's plan final. Plan-polish runs it as its last step, so it runs when decompose finishes. The decomposer does not queue the root itself. One serialized write sets the root's `releasedAt`, clears its `createdByDecomposition`, and reads `executionGate` and `codeApprovalRequired` from the root's Effort:

- When `codeApprovalRequired` is true, the root and any Story whose effective merge policy ranks above `manual` are lowered to `manual` (see [Code-gate lowering](#code-gate-lowering)). This holds whatever the execution gate says.
- When the execution gate says start (`false`, or `auto` with `codeApprovalRequired` not true), the root joins the back of its Project's [work queue](#work-queue). A root that manual enqueue would still refuse once the plan is final (archived, finished, [held by an open outline check](#outline-check-holds), already queued or parked, or holding a slot) is released and left unqueued, with no `needsAttention`. `true`, or `auto` with `codeApprovalRequired` true, leaves the root unqueued for a human start.

The launcher picks up a queued root on its next pass. A root that already carries `releasedAt` is left as it is: a second release changes neither the queue nor merge policy, and prints the stored `releasedAt`. Release refuses an id that is not a work root. A zero exit prints `releasedAt`.

### Work queue

`workQueuedAt` (ISO string, optional) on a work root records when it joined the queue. `workQueuePosition` (positive integer, optional) is its place among that Project's queued roots. `workParkedAt` (ISO string, optional) is set while the root is parked. All three are system writers: `apply` preserves them, and kind `set` does not accept them. `issue root get <id> workQueuedAt`, `issue root get <id> workQueuePosition`, and `issue root get <id> workParkedAt` read them. Roots that already carry `workQueuedAt` and lack `workQueuePosition` receive positions in `workQueuedAt` order, id as the tie-break, per Project, after any position already stored.

`maxImplementingRuns` (integer ≥ 1, default `1`) is the per-Project cap on held slots, and it covers every implementing start, human or automatic. Set and read it with `issue project get|set <id> maxImplementingRuns <n>`. The Project settings overview shows it as a number field.

**Slots.** A work root holds one of its Project's slots while it has a non-archived `implementing` session, is not archived, is not [superseded](#superseded-work-roots), is not finished, has a runnable Story (`hasRunnableStory` is true), and is not parked. A work root is finished when done or when every unmerged Story in it is Ready to land. A root with `hasRunnableStory` false holds no slot. A paused root keeps its slot. A parked root (`workParkedAt`) keeps its implementing session and holds no slot. A queued root carrying `needsAttention` holds a slot while it has a runnable Story even when it has no implementing session, which keeps a failed start among the active slots. `createIssueChannelSession` refuses a new `implementing` session with `409` code `no-free-slot` while the Project's slot-holding roots number `maxImplementingRuns`, unless the work root already holds a slot. Lowering `maxImplementingRuns` below the held count stops nothing; no new start succeeds until the count is under the cap.

**Release.** Each launcher pass first archives every idle non-archived `implementing` session on a finished work root or a work root whose `hasRunnableStory` is false, so the root holds no slot. Release skips a busy session and retries after the run settles: each settled run schedules a debounced launcher pass, as an issues watcher frame does. When the root has a runnable Story again — work appended later, a parent Story merged, or a stacked Story kicked off — it starts from the queue on a fresh coordinator session.

**Enqueue.** [Release](#plan-release) stamps `workQueuedAt` with the current time and appends `workQueuePosition` (one past the highest position already in that Project) on the work root when the execution gate says start, in the same write that sets `releasedAt`.

A successful launcher start clears that root's `workQueuedAt`, `workQueuePosition`, and `workParkedAt` after the implementing prompt has started. Creating an implementing session through the channel route clears them when the session is created.

**Manual enqueue.** `POST /api/issues/:id/queue` queues an unarchived, unsuperseded, unfinished work root whose plan is final, that is not already queued and does not hold a slot, and returns that root. A root whose plan is not final (`releasedAt` unset) is refused with `409` and reason `plan-not-final`. A root [held by an open outline check](#outline-check-holds) is refused with `409` and reason `outline-check-open`. The cockpit **Ready for implementation** group lists a root only when its plan is final, it is not flagged, and it is either ready to queue or implementing without a slot. That group, the implementing channel, and issue-detail overview enqueue through this route and do not create `implementing` sessions. When a slot is free, this request joins the launcher drain and waits for a pass that began after its queue write, so the start happens before the response. A root that holds a slot is resumed or messaged on its existing coordinator; that message is not appended to a new start.

**Manual dequeue.** `DELETE /api/issues/:id/queue` removes a waiting or parked work root from its Project queue (clears `workQueuedAt`, `workQueuePosition`, and `workParkedAt`) and returns that root. Roots that hold a slot — running, paused, or queued with `needsAttention` after a failed start — are refused with `409`. The cockpit Queue view dequeues waiting rows and parked rows through this route with no confirmation.

**Reorder.** `PUT /api/issues/:id/queue/position` with `{ index }` (zero-based among that Project's waiting roots) moves a waiting root to that index and returns `{ order }`, the Project's waiting root ids in `workQueuePosition` order. An index that is not an integer in `0 .. count-1` is `400`. A root that is not waiting is `409`. The cockpit Queue view drags waiting rows by a `GripVertical` handle through this route and shows a refusal with the error toast; the row snaps back.

**Pause.** The cockpit Queue view shows a `Pause` icon on each running root. It cancels that root's live implementing turn; the root keeps its slot. The implementing composer's control that cancels the live turn is that same `Pause`.

**Resume.** A `Play` icon on a paused root sends `Resume coordination to complete any unfinished tasks.` into that root's non-archived implementing session. When that session is awaiting a human, or the root has `needsAttention`, `Play` opens the root's detail page instead of sending. A root [held by an open outline check](#outline-check-holds) refuses the message with `409` and reason `outline-check-open`.

**Park.** `POST /api/issues/:id/queue/park` sets `workParkedAt` on a paused work root — a slot holder with no live implementing turn — and returns that root. The implementing session stays, and the root leaves the slot count. A running root, a root that does not hold a slot, and a root that is already parked are `409`. The cockpit Queue view shows a `SquareParking` icon on each paused row. Parked rows sit above running rows. The row and its title are dimmed.

**Unpark.** `POST /api/issues/:id/queue/resume` clears `workParkedAt` and `needsAttention`, archives that root's non-archived implementing sessions, and places the root first among the Project's waiting roots. `workQueuedAt` stays when already set and is otherwise stamped with the current time. The route returns that root. A root that is not parked is `409`. A parked root has no live turn, so a busy implementing session there refuses the unpark with `409`. A root [held by an open outline check](#outline-check-holds) refuses it with `409` and reason `outline-check-open`. `Play` on a parked row and on that root's issue detail overview both call this route. The paused-root resume message is not sent; the root waits for a new implementing start.

**Launcher.** The server process drains the queue on boot, on each issues watcher frame, and on each manual enqueue. Launcher passes are single-flight: a drain requested while a pass runs adds one more pass after it, and passes never overlap. For each Project, while its slot-holding roots number fewer than `maxImplementingRuns`, it starts the queued work root with the lowest `workQueuePosition`, skipping a root [held by an open outline check](#outline-check-holds), which stays queued. The start goes through `createIssueChannelSession` with channel `implementing`, role `issue-tracker-implementing-coordinator`, title `Implement <title>`, model `composer-2.5`, and a first prompt stating `Work root` (plus `Message from the human` when a resume note is stored). A `no-free-slot` refusal (another start took the last slot) leaves the root queued, as does an `outline-check-open` refusal. Any other `409` (that work root already has an active implementing run) only clears `workQueuedAt`, `workQueuePosition`, and `workParkedAt`. Any other failure leaves `workQueuedAt`, `workQueuePosition`, and `workParkedAt` in place and sets `needsAttention` with reason `Auto-start failed: <message>`. The root holds its slot. The launcher does not retry that start until `needsAttention` is cleared; the next pass then starts it again.

### Project trunk

A Project's `trunk` is the default git ref for derived `mergeBase` when no
`mergeBaseOverride` applies. It is set with
`issue project set <projectId> trunk <ref>` and read with
`issue project get <projectId> trunk`. It defaults to **`main`** so existing
Projects are unaffected. A work root may override it via imperative
`mergeBase` (stored as `mergeBaseOverride`); its unstacked Stories inherit
that override — see
[stacked-PR merge model](#the-stacked-pr-merge-model).

### Model discriminator (read-only peek)

When scoring verification difficulty, the discriminator may **read-only**
inspect the workspace (file reads and greps; no edits, builds, tests, or writes)
with the workspace as cwd, solely to judge whether required patterns/APIs exist
and how hard verification will be. It does not implement, choose libraries for
the implementor, or plan the solution beyond what scoring requires. Resolve and
use the workspace via the same `issue summary` rules above; honor **Unset →
escalate** — do not peek from an ambient cwd. Exploration volume (many reads
across the tree) is not capped when needed to score accurately.

### Project merge policy

`mergePolicy` decides what happens to a Story once its last Task is `done` —
the steps `finish-branch` runs, including every remote effect. It
can be set on a **Project** and a **work root** (not a Story or Task). Project
`mergePolicy` defaults to **`manual`**, matching today's posture where a human
pushes the Story branch and opens and merges PRs.

**Per-node storage.** Set with `issue project set <projectId> mergePolicy
<policy>` or `issue root set <rootId> mergePolicy <policy>`. Project stores a
required value; a work root stores an optional override (absent means
inherit), stamped from its Effort at mint. Work root writes go through
`setRootMergeSettings` in `human` mode (eligibility, lock, and
`mergeSettingsLock` — see [the stacked-PR merge model](#the-stacked-pr-merge-model)).
`inherit` or `--clear` on a work root clears the override. Project
`mergePolicy` stays on the project set path and cannot be cleared.

**Effective policy.** Each node has an **effective** policy: its stored value
when set, otherwise inherited — work root → Project; every Story → its work
root. On **get**, `issue story get <storyId> mergePolicy` and
`issue root get <rootId> mergePolicy` return the
derived effective value; `issue project get <projectId> mergePolicy` returns
the stored Project default.

**Ceiling lattice.** At set time, `mergePolicy` patches are hard-rejected when
a node's effective policy would exceed its **ceiling** (the parent's effective
policy), or when lowering a parent would leave a descendant above the new
ceiling. The danger order is `manual < merge < fast-forward`
(`MERGE_POLICY_RANK` in `app/server/fields.ts`). A work root with an
explicit non-trunk `mergeBaseOverride` has no ceiling.

<a id="code-gate-lowering"></a>

**Code-gate lowering.** When [release](#plan-release) reads
`codeApprovalRequired: true` on the root's Effort, the root and each
Story whose effective merge policy ranks above `manual`, or above its
new ceiling, are lowered to `manual` in the same serialized write as
`releasedAt`. Nodes already at effective `manual` are left without a
redundant stored override. Nothing raises merge policy back.

The work loop **always** finishes a Story by spawning the git subagent in
`finish-branch` mode; the coordinator never reads or branches on `mergePolicy`.
Only the git subagent interprets it, from `issue story get <storyId>
mergePolicy` (the Story's effective policy), so there is exactly one reader and
the skill can never contradict the field. `merge` and `fast-forward` run their
`git` in the Project workspace (same cwd rules as above); `manual` only reads
the Story's local commits, in the Story worktree.
`finish-branch` has no shared first step: each policy
owns its own remote effect, and no policy pushes the Story branch or checks
whether a PR exists. Once a PR is open, new Story commits reach it only when a
human pushes them.

- **`manual`** — store a proposed pull request description in the Story's
  `prDescription` when it has none, and stop with the Story's commits local.
  The description is one or two sentences that say what the change is and
  why it is needed, from the Story's title and description and the subjects
  of its local commits (`<mergeBaseRef>..<branchName>`). When the
  description is empty and the subjects do not help, one sentence from the
  title is enough. A stored description is left alone, including when the
  Story is finished again. It never touches the remote, never opens a PR,
  and never sets `merged`. A human pushes the Story branch and opens and
  merges the PR later. (Default.)
- **`merge`** — merge the Story's git branch into its derived `mergeBase`
  with `--no-ff`, push that ref to `origin`, and set `merged` via
  `issue story set <storyId> merged true` (Story derives to `merged`). This is
  the local, no-PR integration path. Setting `merged` does not write child
  `mergeBase` keys — children re-derive on the next read (see
  [stacked-PR merge model](#the-stacked-pr-merge-model)). When a parent lands,
  **GitHub retargets** open child PRs; the tracker only updates metadata —
  finish-branch never runs `gh pr edit --base` (or any PR retarget CLI).
- **`fast-forward`** — fast-forward the derived `mergeBase` to the Story's tip
  (`git merge --ff-only <branchName>`), push that ref to `origin`, and set
  `merged` via `issue story set <storyId> merged true` (same end state as
  `merge`). Unlike `merge`, this lands the Story's commits directly on the base
  with no merge commit. If the base has advanced so a fast-forward is
  impossible, escalate (`needsAttention`) rather than force-merging — see
  **Failure and recovery**. Ranks highest on the merge-policy danger order.

`merge` and `fast-forward` write no `prDescription`, because the Story lands
in that step with no pull request.

**Unpushed merge guard.** `issue merge` refuses before any `gh` call when
the Story's `unpushedCommitCount` is above `0`. The refusal is `409 conflict`
(`reason: "unpushed-commits"`, `unpushedCommitCount`, message `1 unpushed
commit` or `<count> unpushed commits`). `issue story merge` and
`POST /api/issues/:id/merge` share that refusal, including auto-merge. There
is no override flag. The refusal does not set `needsAttention`.

**Flag stale children.** A successful `merge`, `fast-forward`, or **`issue
merge`** advances the finishing Story's base branch `Bp` (`Bp` is the
finisher's derived `mergeBase` at land time). The stale-sibling cascade rides
the finisher's `merged` write and is all-or-nothing: a Story recorded merged
has had its stale siblings flagged in the same write, or nothing was written.
The write is refused only when the landed base cannot be resolved and a
started, unmerged sibling with a branch exists in the Project. Flag every
not-yet-merged Story other than the finisher whose derived `storyStatus` is
not `not-started` (skip when `branchName` is empty) and whose derived
`mergeBase` is `Bp`, with `needsRebase <Bp>` in the same batch as the
`merged` write. It never rebases those Stories. `manual` does not advance
a base and never flag.

**Resumable / idempotent.** The work loop is resumable, so finish-branch may run
twice for the same Story. For `merge` / `fast-forward`, the git subagent reads
`issue story get <storyId> merged` before acting; when it is already set, it
does not re-merge / re-push the base, and the finisher's `merged` write is a
no-op (unchanged JSON), so stale siblings are not re-flagged. **`manual`**
reads `prDescription` first; when one is stored, a re-run leaves it as it is
and does nothing else.

**Failure and recovery.** On failure the git subagent raises attention on the
Story (`issue story set <storyId> needsAttention true --reason "…"`) and
stops. A `merge` conflict is aborted (`git merge --abort`) so the `mergeBase`
ref is never left half-merged; but a *completed* local merge whose base push
failed is left in place — with `merged` still unset it is exactly the resumable
state above, so the retry just re-pushes the base. A `fast-forward` that cannot proceed
because the base advanced leaves the base untouched and escalates with a reason
that rebase is needed — never partial state.

### Project labels

A Project owns a **closed catalog** of colorful labels; Efforts and Stories
may carry **assignments** that are ids from that catalog. Work roots, Tasks, and
Projects never carry assignment arrays (Project holds the catalog only).

**Catalog shape** (Project `labels`):

| field | type | notes |
| --- | --- | --- |
| `id` | kebab string | chip text; unique within the Project catalog |
| `color` | `#RRGGBB` | six hex digits only (case-insensitive) |
| `description` | string? | optional; max 120 characters when present |

**Assignments** (Effort / Story `labels`): `string[]` of catalog ids —
unique, order preserved. Multi-label. Assigning an id absent from the
containing Project's catalog is refused (labels are never created on the fly
from an issue edit). Integrity reports unknown assignment ids as problems.

**Catalog mutations** (same write as the catalog change):

- **Remove / clear** — dropping catalog entries strips those ids from every
  Effort / Story assignment in the Project.
- **Rename** (`oldId` → `newId`) — rewrites the catalog entry's `id` and
  retargets matching assignments; refused if `newId` already exists in the
  catalog (or is not kebab-safe).

**CLI.** Kind-scoped `get` / `set` only:

- Catalog: `issue project get|set <id> labels` with `--add` (JSON object upsert
  by `id`), `--remove <ids...>`, `--rename <oldId> <newId>`, `--clear`.
- Assignments: `issue effort|story get|set <id> labels` with
  `--add|--remove|--clear` (and positional JSON array replace).

**Readouts.** `issue <kind> view` prints `labels: id1, id2` when non-empty
(Project: catalog ids; Effort / Story: assignment ids). `issue tree`
appends `labels=id1,id2` on Story rows when non-empty.
`issue summary` omits labels. No CLI `--label` (or similar) filter.

**`apply`.** Catalog and assignments are **imperative only**; `apply`
preserves both (same class as `workspace` / `mergePolicy` / `model`).

Work root — the work root / Story / Task needs-attention common fields plus
the fields below. It is stored as `<effortId>/roots/<rootId>/root.json`; the
graph's `kind`, `partOf`, `effort`, and `title` come from where the file sits,
and the graph's `mergeBaseOverride` is stored as `mergeBase`.

| field | type | notes |
| --- | --- | --- |
| `partOf` | string | the Effort's Project id (fixed) |
| `effort` | string | the Effort id (fixed) |
| `mergeBaseOverride` | string? | stamped from the Effort at mint; set via imperative `mergeBase`; unstacked Stories inherit this as their derived `mergeBase` (see [stacked-PR merge model](#the-stacked-pr-merge-model)) |
| `mergePolicy` | `"merge"` \| `"manual"` \| `"fast-forward"`? | stamped from the Effort at mint; optional stored override; effective value derived on get (see [Project merge policy](#project-merge-policy)) |
| `archived` | boolean | defaults `false`; see [Archived visibility](#archived-visibility) |
| `workQueuedAt` | ISO string? | when this root joined its Project's queue; system writer; get only; `apply` preserves (see [Work queue](#work-queue)) |
| `workQueuePosition` | positive integer? | this root's place in its Project's queue; system writer; get only; `apply` preserves (see [Work queue](#work-queue)) |
| `workParkedAt` | ISO string? | set while this root is parked; system writer; get only; `apply` preserves (see [Work queue](#work-queue)) |
| `releasedAt` | ISO string? | when this root's plan was released; system writer; get only; `apply` preserves (see [Plan release](#plan-release)) |
| `source` | string? | the work root this one was derived from; written once at [derive](#derive) and never changed; get only; `apply` preserves |
| `leftOut` | string? | prose naming what this derived work root leaves out of its source's change; stored when a proposal that carries it is applied (see [Shape proposals](#shape-proposals)); absent when none has; get only; `apply` preserves |
| `createdByDecomposition` | `true`? | set while this root is the one its decomposition created; written when [Decompose, Redecompose](#decompose-and-placement), or [derive](#derive) creates the root, cleared by [release](#plan-release); get only; `apply` preserves |

No description, `blockedBy`, comments, or attachments.

Story — the work root / Story / Task needs-attention common fields plus:

| field | type | notes |
| --- | --- | --- |
| `partOf` | string | the work root id (required) |
| `branchName` | string? | set once the git branch is created; rename refused while stacked children exist |
| `worktreeSetupFailed` | boolean? | absent until set; true when the Project `setupCommand` last exited non-zero against this Story's worktree |
| `stackedOn` | string? | single fork-point Story id (must be in the same work root); absent => unstacked |
| `coversOutlineVersion` | positive integer? | optional; the Effort outline version this Story covers (see [Relationships](#relationships)) |
| `locked` | boolean? | absent until set (absent reads as unlocked); a locked Story takes no new Tasks — `issue story append` and `apply` refuse them, and placement puts that work in a new Story in the same work root; the Story Overview toggles it; `apply` preserves |
| `prUrl` | string? | optional |
| `prDescription` | non-empty string? | absent until set; the proposed pull request description; finish-branch writes it under `manual` when absent and never under `merge` or `fast-forward` (see [Project merge policy](#project-merge-policy)); read with `issue story get`, written with `issue story set`, clear with `--clear`; no page shows it; `apply` preserves |
| `merged` | boolean | defaults `false` |
| `mergedAt` | ISO string? | absent until set; stamped when `merged` flips false→true (`issue merge`, local merge / fast-forward delivery, or `issue story set <id> merged true`) with the current time unless the caller supplies one; re-setting `merged` true on an already merged Story leaves it unchanged; readable via kind [`get`](#kind-scoped-get--set); not settable except on that flip; `apply` preserves |
| `needsRebase` | string? | optional; branch to rebase onto when a base advanced under this Story; set by the finisher Story's `merged` write (via finish-branch, `issue merge`, or any path that flips `merged` false→true) on started, not-yet-merged Stories whose derived `mergeBase` matches the advanced base (see [Project merge policy](#project-merge-policy)); clear with `--clear`; tree chip `needsRebase=<branch>` when set |
| `review` | `"passed"` \| `"failed"` \| `"awaiting-human"`? | absent until set; `passed` / `failed` are the spec-review verdict; `awaiting-human` pauses for a human (`request-human` sets it, `human-done` clears it) |
| `reviewedTasks` | string[] | Task ids the stored review covered; defaults `[]`; never rendered as a tree chip |
| `retro` | `"in-progress"` \| `"done"`? | absent until set; informational record that retro ran (`in-progress` while mining, `done` after terminal comment); no workflow branches on it |
| `labels` | string[]? | assignment ids from the containing Project catalog; unique, order preserved (see [Project labels](#project-labels)) |
| `copiedFrom` | string? | the source work root's Story this one was copied from; written once when a proposal is applied and never changed (see [Shape proposals](#shape-proposals)); get only; `apply` preserves |
| `commitSyncCheck` | object? | `{ outline, status, queuedAt?, commits, taskIds, recheckCommits?, conversationId?, reconcilerConversationId?, version?, verdict?, descriptionUpdated?, failure? }` where `status` is `"queued" \| "checking" \| "waiting" \| "reconciling" \| "failed" \| "settled"`, `verdict` is `"unchanged" \| "yes" \| "not-now" \| "dismissed"`, and `failure` is `{ phase: "check" \| "reconcile", reason }`; written by `sync-from-commits` and outline-check lifecycle transitions (see [Outline check](#outline-check)); get only; `apply` preserves |

Task — the work root / Story / Task needs-attention common fields plus:

| field | type | notes |
| --- | --- | --- |
| `partOf` | string | the Story id (required) |
| `status` | `"todo"` \| `"in-progress"` \| `"done"` | defaults `todo`; the only stored status |
| `commits` | string[] | ordered oldest first; each element a full 40- or 64-character hex object name; defaults `[]`; set via `issue task set <taskId> commits '<json array>'` or appended with `issue task add-commit <taskId> <sha>` (refuses a sha already on that Task); presentation surfaces show the head (last element) |
| `noDiff` | boolean? | absent until set; signals no source-controlled implementor changes |
| `coversOutlineVersion` | positive integer? | optional; the Effort outline version this Task covers (see [Relationships](#relationships)) |
| `appended` | boolean? | readable via kind [`get`](#kind-scoped-get--set); not settable — `issue story append` and `issue story update-from-merge-base` set it on created Tasks |
| `manual` | boolean? | readable via kind [`get`](#kind-scoped-get--set); not settable — `issue story sync-from-commits` sets it on created Tasks, which record commits made outside the work loop |
| `judgment` | `"low"` \| `"mid"` \| `"high"`? | absent until set; the `implement` matrix row for this Task; any other value is refused; clear with `--clear` |
| `verificationDifficulty` | `"low"` \| `"mid"` \| `"high"`? | absent until set; the `implement` matrix column for this Task; any other value is refused; clear with `--clear` |
| `model` | string? | absent until set; a model pin pinned over the matrix. A write must name an available model pin (validated via `assertWritablePin`); a refusal names the value, why it was refused, the closest available pin ids, and `issue pin list`. Clear with `--clear` |

List and detail responses (`GET /api/issues`, `GET /api/issues/:id`, and
the detail every write returns) carry a derived, never-stored
`resolvedModel` on each Task: `model` when set, otherwise the `implement`
cell at (`judgment`, `verificationDifficulty`). It skips the availability
check, so an unavailable key appears as stored. It is absent when the Task
has no `model` and is missing either score. `issue tree` prints
`model=<id>` on a Task row when it is present and omits the chip when it
is absent; a retired built-in id prints `model=<id> -> <successor>`. The
Task detail header and the Story's task rows show that same label in the
model badge, omitted when absent. The Task detail form shows it read-only,
with the same marker. `issue task model` is the
checked form (see [Kind-scoped ops](#kind-scoped-ops)).

Deliberately excluded: `rank`/priority (sibling order is stored as `order`, not
authored as a separate priority field), freeform per-issue labels outside the
Project catalog (see [Project labels](#project-labels)), inline
`description`/comment log (they are separate files), and status history.

### Record commit

When the git subagent runs in `record-commit` mode, it records one commit for
one Task — or none, when the working tree is clean. It writes no Task `status`
and no other Task field. The mode commits the working tree on the Story branch.

1. Detect an in-progress merge with `git rev-parse -q --verify MERGE_HEAD`.
   `MERGE_HEAD` is the only merge gate — a leftover `MERGE_MSG` without it
   follows the non-merge path below.
2. **When it succeeds:**
   - If unmerged paths remain (`git diff --name-only --diff-filter=U` is
     non-empty): `issue task set <taskId> needsAttention true --reason "…"`
     naming those paths, and stop — no `git add`, no commit, no `add-commit`.
   - Otherwise: `git add -A`, then `git commit --no-edit` with no `-m` (Git
     uses `MERGE_MSG`). Then `issue task add-commit <taskId>
     $(git rev-parse HEAD)` only — do not persist subject or body on the Task.
3. **When it fails** (no merge in progress):
   - If `git status` is clean (empty): report that there is nothing to commit,
     and stop. A clean tree is a normal outcome, not an error.
   - Otherwise `git add -A`, read the staged diff and compose a single-line
     subject (lowercase imperative, fewer than 80 chars; Task title is context
     only), then `git commit -m "<subject>"`.
   - `issue task add-commit <taskId> $(git rev-parse HEAD)`.

### Tree nesting and order

The tree nests a Story under the Story it forks from: a Story renders as a
child of its `stackedOn` Story (which must be in the same work root), so
indentation mirrors the git stack depth. A Story with no `stackedOn` renders
directly under its work root. Under a Story, its own Tasks render first, then
the Stories stacked on it. Story order is therefore **pure stacked
depth-first** over `stackedOn` alone. Within one nesting level, siblings are
ordered strictly by stored `order` (never `createdAt` or `id`). Unstacked
Stories under a work root are traversed depth-first (each immediately followed
by what stacks on it); siblings at every level sort by `order`. Work roots sort
by `order` within their own per-Project group, and Projects sort by `order`.
Duplicate `order` within a sibling group is an integrity problem.

**Projects scope the view.** A Project is the top-level container: every
Effort and work root is `partOf` exactly one Project. The web UI lists
Projects in a sidebar; selecting one scopes the view to that Project's
Efforts, their work roots, and each root's Stories and Tasks. Projects
themselves are not rendered as nodes inside the tree — they are the
selectable root. Projects are ordered by `order`.

**Stored `order`.** Every issue carries an integer `order` within its sibling
group. Authors never write it in an apply doc — `apply` infers it from array
position (and rejects an explicit `order` key). Imperative `add` appends
(`max + 1`); reparenting without an explicit `order` patch re-appends in the new
group. Tree emission is structural DFS (each level sorted by `order`), never by
`id` or `createdAt`.

<a id="archived-visibility"></a>

### Archived visibility

An Effort, work root, Story, or Task carries a stored boolean `archived`
(default / absent = `false`). Projects are never archived. Setting `archived`
true or false on a node applies the same value to everything it contains
(cascade); archiving an Effort archives its work roots, Stories, and Tasks.
Creating a child under any archived ancestor starts the child
`archived: true`. Archiving a child while its parent stays unarchived remains
allowed. `issue tree` and `issue list` omit archived rows by default; pass
`--show-archived` to include them. In the web UI, the Project Structure tab
hides archived Efforts unless the client "Show archived" toggle is on (default
off, beside the artifact filters); archived work roots under an Effort appear
on its [Effort page](#effort-page) Work root stage. Issue detail headers
(overflow menu) and Effort settings expose Archive / Unarchive actions that
PATCH `archived` through the same cascade path as CLI `set`.

## `comments.jsonl` message shape

Each line of `comments.jsonl` is one JSON object — a comment
(`commentSchema` in `app/server/schemas/issue.ts`), a thread event, a
comment edit, or a comment publication. The log stays **append-only** — lines are never edited or
deleted in place. A comment's body on read is the latest `comment-edit`
for that id, or the original body when it has none.
Resolution is a thread event, not a flag on the comment.

| field | type | notes |
| --- | --- | --- |
| `id` | string | non-empty; server-stamped UUID on append (absent from caller input) |
| `role` | string | non-empty; the author role (e.g. `agent`, `human`, `github-bot`) |
| `name` | string? | optional author display name |
| `body` | string | Markdown, may contain `issue:` links; non-empty, except a `human-response` with no note stores `""` |
| `at` | ISO string | server-stamped on append (not supplied by the caller) |
| `replyTo` | string? | when set, the `id` of the thread **root** this message replies to |
| `type` | `"human-request"` \| `"human-response"` \| `"runtime-failure"` \| `"review-question"` \| `"reversal"`? | absent on ordinary comments; `request-human` writes `human-request` on a thread root, `human-done` writes `human-response` on the reply, `report-runtime-failure` writes `runtime-failure`, `ask-review-question` writes `review-question` on a thread root, `report-reversal` writes `reversal` |
| `anchor` | object? | optional line or file anchor on a root comment only (see below) |
| `kind` | `"review"` \| `"question"`? | thread root only; absent means review. Refused on a reply and on a non-review issue |
| `source` | object? | optional origin: a GitHub mirror or a code reviewer run (see below) |

**Source (`source`).** Names where a comment came from when neither a human
nor an agent wrote it on the tracker by hand. `kind` selects one of two
shapes.

A `github` source is set on a comment mirrored from a GitHub pull request,
and on read on a local comment a `comment-published` record names. Members are `kind` `"github"`, `id` (the GitHub node id), and `url` (the
comment's page on GitHub). Append refuses a second comment with the same
`source.id` on the same issue. The server stamps that comment's `at` from
the GitHub comment's created time. A review summary uses its submitted time.

A `code-reviewer` source is set on a finding the [code reviewer](#code-reviewer)
posts. Members are `kind` `"code-reviewer"` and `runId`, the id of the
conversation that posted it. Mirror sync, the GitHub icon, and `id`
uniqueness apply to a `github` source only.

A GitHub `User` is `role` `human`. A GitHub `Bot` is `role` `github-bot`.
`name` is the login. A deleted account, an organization, or any other actor
is not mirrored. A blank body is not mirrored.

The sync pass maps three GitHub surfaces onto tracker comments:

- A pull request conversation comment becomes a root comment with no anchor.
- A pull request review summary becomes a root comment with no anchor. A
  pending review is not mirrored.
- An inline review thread becomes an anchored root (a line or a file) plus
  replies. `replyTo` names that tracker root. A reply whose parent was not
  mirrored is not stored.

A GitHub edit of a mirrored comment appends a `comment-edit` when the fetched
body differs from the tracker copy's current body. The edit's `at` is the
GitHub updated time. Its `role` and `name` are copied from the tracker
comment. The original comment line stays, and reads show the edited body.
The first import of a comment stores the current body on that comment and
does not also append a `comment-edit`. The append follows the fetched body,
including a comment the editability rule below would refuse.

A comment GitHub no longer returns stays on the tracker. A delete does not
remove the tracker copy or append a record.

The sync pass writes these comments on each review with that pull request:
its stored `pr`, or else its Story's `prUrl`. It does not write them on a
Story. A review with no pull request is
left alone. One review's failure does not stop the others. A reply, a
question and its researcher, resolve, and dismiss are stored on the review
and are not posted to GitHub, except when the human posts the review to
GitHub (below).

Comments already mirrored onto a Story move once onto that Story's review,
including their replies, edits, and thread events. The review is created when
the Story has none. Other Story comments stay.

**Threading (`replyTo`).** A thread is one root plus an ordered list of
replies. Threads are exactly **one level deep**: `replyTo` must name a comment
that has no `replyTo` of its own. A reply to a reply is **refused** at append
time (not flattened silently). `replyTo` referencing an unknown id is refused.
`replyTo` and `anchor` cannot both be set on the same comment; replies carry
no anchor of their own.

**Anchor (`anchor`).** Binds the comment to a line, a line range, or a whole
file at an immutable commit. A line anchor sets `side` and `line` (and
optional `startLine`). A file anchor sets `path` and `commitSha` only —
`side`, `line`, and `startLine` are absent. Object members:

| member | type | notes |
| --- | --- | --- |
| `path` | string | repository-relative file path |
| `side` | `"old"` \| `"new"`? | required with `line`; absent on a file anchor. Which side of the diff the anchor points at |
| `line` | number? | required with `side`; absent on a file anchor. Anchored line (1-based) on that side |
| `startLine` | number? | line anchors only; when set, range start (1-based); must satisfy `startLine <= line` |
| `commitSha` | string | full 40- or 64-character hex object name; validated on append; never inferred from the issue |

On a review, a new anchored comment without a `github` source must place where a
GitHub pull request review could take it, from every writer (UI, CLI,
agents, and the code reviewer's findings). Its `commitSha` must be one of the review's commits, and its file
must be in the diff from the review's base to that commit (`path` names the
side's end of a rename; a file anchor may name either). A line anchor's
`startLine` (or `line`) and `line` must fall in one hunk of that file's
diff on its `side`: the changed lines and the three lines of context `git
diff` prints around them, not context the reader expands. The check reads
local refs only and does not fetch. Otherwise append
refuses with `400` (`validation`) naming the path and lines. The review
diff UI hides its line comment control on expanded context and refuses a
selection outside one hunk. Mirrored comments (a `github` source) skip the check.

**Thread event (`type: "thread-event"`).** Records a change to a thread's
state. Thread events are recorded only on a review issue's log. Members:

| member | type | notes |
| --- | --- | --- |
| `threadId` | string | id of the thread **root** |
| `event` | `"resolved"` \| `"unresolved"` \| `"linked"` \| `"dismissed"` \| `"reopened"` \| `"converted"` \| `"included"` \| `"excluded"` \| `"researcher-session"` | `linked` carries `taskId`. `researcher-session` carries `conversationId`, and `recovered: true` when that session replaced an archived or unreadable conversation. `dismissed`, `reopened`, and `researcher-session` apply only to a question thread. `converted` is human-only and applies only to an open question thread; it turns that thread into a review thread without removing its comments. `included` and `excluded` record whether an open, unlinked review thread goes out with the next submission; the latest one wins, and the event carries no reply. With neither event, a root whose `source.kind` is `github` or `code-reviewer` is not included and every other root is. Question, task-linked, and non-open threads refuse the event |
| `by` | `{ role, name? }` | who recorded the event |
| `at` | ISO string | server-stamped on append |

**Comment edit (`type: "comment-edit"`).** Appends a new body for an existing
comment. The original comment line stays. Members:

| member | type | notes |
| --- | --- | --- |
| `commentId` | string | id of the comment this edit replaces |
| `body` | string | non-empty replacement body |
| `at` | ISO string | server-stamped on append |
| `role` | string | non-empty author role |
| `name` | string? | optional author display name |

Edits apply in log order; the last one for a `commentId` is that comment's
body on read. An edit whose `commentId` is not a comment in the log is
skipped into `problems`.

A comment is editable when its thread is an anchored review thread (a line
or file anchor, `kind` review, including a converted question) on a review,
that thread is open with no linked Task, and the root id appears in no
submission of that review. A researcher reply (`replyTo` set, `role`
`agent`, `name` `Researcher`) is never editable. A comment with a `github`
source is never editable. A code reviewer finding follows the rule for any
anchored review thread. Unconverted questions and unanchored notes are never
editable. A comment that is not on a review is not editable.

`PATCH /api/issues/:id/comments/:commentId` with `{ body }` appends one
comment-edit, stamps `role` `human`, and returns the updated message.
`issue comment <id> --edit <commentId> --body <text>` appends the same
record using `--role` and optional `--name`, and prints the comment id.
`--edit` is exclusive with anchor flags, `--reply-to`, and `--kind`, and
also with `--link-task` and `--include`. A non-editable comment is refused
with `cannot edit comment "<id>": <reason>`, where `<reason>` is
`submitted`, `linked`, `question`, `researcher reply`, `note`,
`resolved` (the thread is no longer open), or `github`. The HTTP status is `409`. An
unknown comment is `404`. The append changes `comments.jsonl`, so the
issues watcher publishes a comments-scope event.

**Comment publication (`type: "comment-published"`).** Links a local review
comment to the GitHub comment it was posted as. Members are `commentId`,
`source` (the same shape as a comment's `source`), and `at`. On read the
named comment carries that `source`, so the sync pass treats its GitHub copy
as already stored and lands no duplicate, and later GitHub edits fold in as
for any mirrored comment. Thread inclusion's default still follows the
root's stored `source`. A
publication whose `commentId` is not a comment in the log is skipped into
`problems`.

**Posting a review to GitHub.** A UI-only human action, offered in the
Submit dialog of a review with a pull request (its stored `pr`, or else its
Story's `prUrl`) as the alternative to submitting to local agents. There is
no CLI verb or agent tool for it, because the post speaks as the human's
`gh` login. `POST /api/projects/:projectId/reviews/:reviewId/github-review`
with `{ event, summary? }` posts one GitHub review (REST API version
2022-11-28) and returns `201` with `{ url, posted }`: the review's page and
the number of comments posted. `event` is `COMMENT`, `APPROVE`, or
`REQUEST_CHANGES`. `summary` is the review body. GitHub requires it for
`REQUEST_CHANGES`, which refuses with `400` without one. A `COMMENT` needs
a summary or comments to post (`400` with neither); with no summary and no
comment that fits in the review itself, its comments post without a review
and `url` is the pull request's.
The route refuses with `403` unless the request carries
`Sec-Fetch-Site: same-origin`, which a browser stamps and a shell client
does not send by default. That check guards against an accidental non-UI
call; it is not authentication. A review with no pull request is refused
with `400`.

The post takes the threads a local Submit would take (submittable: eligible
and included). From each it sends every comment with no `github` source and a
non-blank body, root first. A thread whose root has no anchor is left out,
because GitHub threads replies only under an inline comment and a note has
no inline place. Before anything posts, every new root is placed in the
review's diff at its commit (the review placement rule under **Anchor**); one that does not
place refuses the whole post with `400` naming it, so it can be excluded.
GitHub names a file by its post-image path on both sides, so an old-side
anchor on a renamed file posts under the new name. New line-anchored roots
on the first such root's commit go in the review as draft comments at their
path, side (`old` is `LEFT`, `new` is `RIGHT`), and lines. A new file-anchored root, or a line root on another
commit, posts as its own review comment at its own commit. A reply posts as
a reply in GitHub's thread. Everything outside the review posts before the
review is created, so a failure there submits no review event; only the
replies to the review's own draft comments post after it. Each posted
comment appends a publication as soon as GitHub returns it, and then each
posted thread gets an `excluded` event, so the next Submit starts clean. A
failure after anything posted says what posted (naming the review's URL once
it exists); comments already linked do not post again. The post and the sync
pass for that review do not interleave.

`GET /api/issues/:id/comments` returns `messages` plus derived `threads`:
`{ rootId, kind: "review" | "question", state: "open" | "resolved" | "dismissed", linkedTaskId?, researcherConversationId?, readyToTask, included, researcherRun?, converted? }`.
Every message carries `editable: boolean` from the comment-edit rule above,
and its `body` is the latest edit.
`kind` is `review` when a `converted` event exists for that root; otherwise it
is the root comment's `kind`, or `review` when that field is absent.
`converted` is `{ by, at }` from that event. `state` is the last state event
for that root (`resolved`, `unresolved` → open, `dismissed`, `reopened` →
open), or `open` when there is none. `converted` does not change `state`.
`readyToTask` is true only for an open review thread with no linked Task. A
question thread is never ready to task; a converted thread is a review thread
and follows that rule. `included` is the latest `included` or `excluded`
event, or, when neither has been recorded, `false` for a root whose
`source.kind` is `github` or `code-reviewer` and `true` for every other root. It is meaningful
on an open review thread with no linked Task. A resolved thread keeps that
value and shows it again when reopened. A thread is submittable when it is
ready to task, included, and no unfinished submission claims it. Both
submission takes only submittable threads. A submission records those ids and leaves
the threads open. A ready thread that is not included stays open and is not
taken. `researcherConversationId` is the last
`researcher-session` event's `conversationId`, omitted once the thread is
converted. An event whose `threadId` is not a root is skipped into `problems`.

**Question researcher.** Posting a question root on a review through
`POST /api/issues/:id/comments` starts that question's researcher before the
route responds: a fresh conversation on the review's `review` channel (offered
on every review) with role
[`issue-tracker-review-question`](agents/issue-tracker-review-question.md) at
its model pin. Its prompt is the role body, then the review id, thread id, and the
checkout the review reads (its own when that directory is live, otherwise the
Story worktree), an anchor line when the question has one, the off-tip line when that
anchor is not the reviewed tip, and the question. It has no Story or Diff line
and no lead-in about the Story's changes. Initial and recovery prompts share
this tail. The role reads `issue view <reviewId>` for sources and
`diffRange`, runs `issue summary <storyId>` only when the view names a Story,
and uses the prompt worktree for git. A ready `diffRange` is what the change
touches; `diffRange: none` or unresolved ranges are handled in the role body.
When the anchor commit is not the reviewed tip, the prompt says so. The
researcher's working directory is that worktree: it reads the anchored code
with `git show` and explores the working tree for what has changed. Once the
run has started, or has failed to start, the
server appends `researcher-session` with `by: { role: "agent", name: "Researcher" }`.
The researcher reads code read-only and replies in the thread with
`issue comment <reviewId> --reply-to <threadId> --role agent --name Researcher`.
A CLI-posted question starts no researcher.

A human reply (`role` `human`) to an open question thread through
`POST /api/issues/:id/comments` resumes that thread's recorded researcher
conversation, using the reply as the prompt. A live run receives the reply
directly; a run that does not accept it holds the reply and sends it when
the run finishes. An archived conversation, or one that cannot be read, is
replaced: a new review-channel conversation is seeded with the role body,
the shared prompt tail, and the thread's messages in order,
and a `researcher-session` event with `recovered: true` becomes the current
conversation. The first non-human reply after that event, and before the next
`researcher-session`, has read-time `newSession: true`. `issue view --comments`
appends ` (new session)` after that reply's author. A reply on a dismissed
question, a converted thread, a review thread, or from a non-human leaves the
researcher as it is.
A CLI-posted reply does not resume it.

`researcherRun` is read-time only, served by the comments route on an open
question thread with no non-human reply after the latest human message on
the thread (the root, or a later human reply):
`{ status: "running" | "finishing", startedAt } | { status: "failed", startedAt, error }`.
`startedAt` is when that run started. `running` while its run is live,
including a launch that has not opened a conversation yet. `finishing` when
the run is not live, the conversation has no run-end marker yet, and no
qualifying reply exists. `failed` when that marker is recorded and no
qualifying reply exists, or when the launch fails before it opens a
conversation. `error` is the last transcript `error` event at or after
`startedAt`, which a review-channel run that ends other than `finished`
records. When there is none, it says the run ended without a reply, or that
the conversation no longer exists. The researcher conversation records the
run-end marker after its transcript has fully flushed, and only once that
run is not continuing into a replay or a held follow-up. A new run clears
the marker when it becomes live. A launch that fails before a conversation
exists is `failed` without a marker.
`POST /api/issues/:reviewId/threads/:threadId/researcher/retry` starts a fresh
researcher conversation for that question and returns `204`. It refuses with
`conflict` unless `researcherRun` is `failed`. Each researcher conversation is
listed among the review's agent runs with role `issue-tracker-review-question`.

<a id="code-reviewer"></a>

**Code reviewer.** `POST /api/projects/:projectId/reviews/:reviewId/code-review`
with an empty body starts one code reviewer run over the review's whole diff
and returns the review with `201`: a fresh conversation on the review's
`review` channel with role
[`issue-tracker-code-reviewer`](agents/issue-tracker-code-reviewer.md) at its
model pin. Launch is refused when the review is archived (`400` `validation`),
already has a code reviewer run in flight (`409` `conflict`), has no live
checkout (`400` `validation`), or has an empty diff (`400` `validation`). The
run's working directory is that checkout. Its prompt is the role body, then the
review id, the whole-diff range the Diff tab shows, and the checkout. When
the review names a Story, the prompt names that Story, whose description and
Tasks state the intent. Otherwise it carries the pull request's URL, title,
and description, read from GitHub at launch.

The role runs on the `read-only` profile, and its extension adds one write, the
`review_finding` tool. `review_finding({ path, line?, startLine?, side?, kind, severity, body })`
posts one thread root on the review of the conversation that calls it and is
refused in any other conversation. Omitting `line` anchors the finding to
the file; `side` or `startLine` without `line` is refused. A `line` requires
`side` (`old` or `new`), and `startLine` must satisfy `startLine <= line`.
`kind` is `Correctness` or `Security`. `severity` is `Blocking`,
`Should fix`, or `Consider`. Any other value is refused. The tool stamps the
anchor's `commitSha` to the reviewed tip (the Story tip when the review
names a Story, the pull request head otherwise), `role` `agent`, `name`
`Code reviewer`, and `source` `{ kind: "code-reviewer", runId }`, where
`runId` is that conversation's id. The stored body opens with the label,
e.g. `**Security · Should fix**`, then a blank line and the explanation. The
anchor takes the review placement rule under **Anchor**. A finding is an
ordinary anchored review thread in every other way: replies, resolving, Task
links, editing, and outdated handling. It stays out of the next submission
until a human includes it.

Every review response carries `codeReview` when the review has a code
reviewer run:
`{ conversationId, status: "running" | "completed" | "failed", startedAt, endedAt?, findingCount }`
for the most recently started one. `status` is `running` from the launch
until the run is no longer live, then `failed` when the run was stopped
(`run_cancelled`), ended in an `error` event, or was cut off by a server
restart (`host_crash_recovery` or an unscrubbed dead live marker), and
`completed` otherwise. `endedAt` is absent while `running`. `findingCount`
counts the stored comments whose `source.runId` is that conversation, so a
finding later posted to GitHub still counts. Each code reviewer conversation
is listed among the review's agent runs with role
`issue-tracker-code-reviewer`, status `running` / `completed` / `error`, and
its own `findingCount`.

<a id="outline-check"></a>

**Outline check.** A submission on a Story that stores `coversOutlineVersion`
records `outlineCheck` `{ outline, status }`, where `outline` is the Effort id
of the Story's work root and `status` is `checking`, or `queued` with
`queuedAt` when the Effort is busy or already has a queued check (Effort
serialization, below). When `checking`, the server starts a check session
before any tasker as role `issue-tracker-outline-check` (`outlineRole`
`check`) on that Effort's `decomposition` channel, titled
`Check <effort title>`, on the planner model rule
([Outline channels](#outline-channels)); when `queued`, the server's launcher
starts it once the Effort is no longer busy, moving it to `checking` and
opening that session, so the tasker still starts only after it settles. Its
first prompt states `Effort`, `Review`, `Submission`, `Story`, and `Threads`.
An outline save is refused while a pending draft is open, and the error names
the draft's owner. The pending draft is owned by one check: `{ body, review,
submission }` for a review submission, or `{ body, story }` for a Story's
commit-sync check (below). Drafts stored before Story ownership existed read as
review-owned. The outline check amends the outline only for threads that change
what the outline states, and reports with
`issue review outline-check <verdict> <reviewId> <submissionId>` (verdicts
refuse `queued` the way they refuse other wrong phases):

- `unchanged` moves `checking` to `settled` at the latest version. It is
  refused while a pending draft exists.
- `proposed` moves `checking` or `waiting` to `waiting` once the outline
  check has written the pending draft. The outline check then asks the
  outline gate in that session, always for the human. Amend revises the
  draft and asks again.
- `yes` saves the pending draft as the next version without starting
  reconciliation, and moves `waiting` to `settled` at that version with
  `amended: true`.
- `not-now` discards the pending draft and moves `waiting` to `settled` at
  the latest version.

`issue effort outline draft approve <effortId>` and
`POST /api/issues/:effortId/outline-draft/approve` record `yes` for the review
and submission stored on the pending draft. `issue effort outline draft
discard <effortId>` and `DELETE /api/issues/:effortId/outline-draft` record
`not-now`. Both go through the same verdict write as
`issue review outline-check`. On a Story-owned draft, discard is
`issue story outline-check not-now` for that Story, and approve is
`issue story outline-check yes`.

When the check session's run ends with the check `settled`, the server
starts the tasker. Its prompt adds `Effort` and `Version` (the settled
version), and the tasker stamps each new Task's `coversOutlineVersion` with
that version. A run that ends while `waiting` holds for the human's answer. A
run that ends while `checking`, or ends other than `finished`, fails the
submission with that error. Retry resumes the recorded check conversation, or opens a new check session
when that conversation is archived; if the Effort is busy (other than with this
submission's own pending draft) or already has a queued check, Retry queues the
check as `queued` with `queuedAt` for the launcher to start. When an amended
submission becomes `done`, the server starts the reconciler on the Effort's
`decomposition` channel at the settled version with `Story` set to the
review's Story and `Root` set to that Story's work root. The reconciler
refreshes that Story's description and restamps the Story and its open
Tasks. Plan polish does not run. The review's coordinator continues when that
run ends. A start failure is logged, leaves the root `behind`, and the
coordinator continues immediately. The review header shows
`Queued behind another outline check` linking to the Effort's Outline stage
while queued, `Checking outline` while checking, then `Waiting on outline
update` linking to that stage while waiting, then the tasking label.

**Commit-sync outline check.** A `sync-from-commits` that creates Tasks on a
Story whose work root belongs to an Effort with a saved outline writes
`commitSyncCheck` (`{ outline, status, commits, taskIds }`) on the
Story in the same atomic batch as those Tasks, replacing any prior `settled`
record. `status` is `checking`, or `queued` with `queuedAt` when the Effort is
busy or already has a queued check (Effort serialization, below). A Story
outside an Effort work root or under an Effort with no saved
outline gets its Tasks and no record. A sync while the Story's check is still
open (any status other than `settled`) folds into that check (Same-Story
folding, below).

**Same-Story folding.** A sync that creates Tasks on a Story whose check is
open appends the new Task ids and commit SHAs to that record's `taskIds` and
`commits` in the same atomic batch as those Tasks, and opens no second check.
The check then covers the combined set of synced commits:

- `queued` stays `queued` with its `queuedAt`. Its first prompt names the
  combined set when the check starts.
- `checking`, `reconciling`, and `failed` keep their status, and `waiting`
  returns to `checking` with its pending draft kept. Each also appends the
  added SHAs to `recheckCommits`, the commits the check's run has not been
  told about.

While `recheckCommits` is set, `unchanged` and `proposed` are refused with
`409`, naming those commits, so a verdict from a run that was not told about
every folded commit does not settle the check. A check run that ends
`finished` while the record is `checking` with `recheckCommits` leaves the
record `checking`. Once the check conversation has no live or starting run,
the launcher resumes it with a re-check turn naming the added commits, or,
when that conversation is archived or absent, opens a new session whose first
prompt names the combined set. Either start removes the commits it named from
`recheckCommits`. On the re-check turn the agent checks the combined set;
when its pending draft is open it revises that draft, re-runs `proposed`,
and asks the gate again. A `reconciling` record's reconciler finishes at its
version; the record then returns to `checking`, with `version` and
`reconcilerConversationId` cleared, instead of settling. A `failed` record's
`retry` re-runs the failed phase on the combined set the same way, and
`dismiss` clears `recheckCommits` as it settles.

**Effort serialization.** An Effort runs one outline check at a time. It is
busy while it holds a pending draft, while any Story's commit-sync check is
`checking`, `waiting`, `reconciling`, or `failed`, while a tasking review
submission's outline check is `checking` or `waiting`, or is settled with
`amended: true`, or while a session on one of its outline channels
(`planning`, `decomposition`, `mockups`) has a live or starting run, which
covers an amended review's reconciler. A check queued on a busy Effort waits as `queued` with `queuedAt`. When the
Effort is no longer busy, the launcher's pass moves the queued check
(commit-sync or review) with the oldest `queuedAt` on that Effort to
`checking`, clearing `queuedAt`, and launches it as that check kind does. The
pass runs after every run ends, on issue-store watcher frames, and after
`POST .../outline-check/:action`, `POST .../outline-draft/approve`, and
`DELETE .../outline-draft`, so check settlement, draft approval or discard,
failed-check dismissal, and the end of a decomposition run each start the next
queued check without a human.

`POST /api/issues/:id/sync-from-commits` launches the new or folded record
right away when it is `checking`; a `queued` record waits for the launcher to
start it as above. The server's launcher (run at startup and on issue-store watcher
frames and settled runs) launches any `checking` commit-sync record whose
conversation has no live or starting run — covering sync from the UI, HTTP
API, CLI, or an agent, as well as checks interrupted by a restart — and starts
queued commit-sync and review outline checks in `queuedAt` order as above. When
the recorded `conversationId` exists and is not archived, it resumes that
conversation with the outline-check resume prompt, or with the re-check turn
when `recheckCommits` is set; otherwise it opens a new
Outline check session (`issue-tracker-outline-check`, `outlineRole` `check`) on
that Effort's `decomposition` channel, titled `Check <effort title>`, on the
planner model rule, and stores its `conversationId` on the record. Its first
prompt carries `Effort`, `Story`, `Commits` (oldest first), and `Tasks`. A
record whose run is already live or starting is left alone so no check launches
twice. A start error moves the record to `failed` with
`failure: { phase: "check", reason }`.

With commit-sync input, `issue-tracker-outline-check` reads the Effort's latest
outline, the Story's current description, and each synced commit's message and
diff in the Story's worktree. The check has three outcomes.

When the commits leave the outline and the Story description as they state
things, it runs `issue story outline-check unchanged <storyId>` (HTTP
`POST /api/issues/:storyId/outline-check/unchanged` with an empty body). When
the commits contradict the Story description and the outline is still accurate
— the second outcome — the agent rewrites that description with
`issue story set <storyId> description --file <path>`, then runs
`issue story outline-check unchanged <storyId> --description-updated` (HTTP
body `{ "descriptionUpdated": true }`). A commit that changes what the outline
states is the third outcome: the agent writes the full amended body with
`issue effort outline draft set <effortId> <file>`, which opens a draft owned
by the Story, runs `issue story outline-check proposed <storyId>`, posts the
amended body in the Outline check session naming the commits that changed
it, and asks one gate question: **Yes**, **Not now**, or **Amend**. Amend
revises the draft, re-runs `proposed`, and asks again. A commit-sync check
always asks the human; no Effort gate auto-applies it.

`unchanged` requires `checking` (refusing other statuses, naming both), no
pending draft, and no `recheckCommits`. It moves the record to `settled` at the Effort's latest outline
version with `verdict: "unchanged"`. The outline's saved versions stay as they
are. `--description-updated` sets `descriptionUpdated: true`; omitted, that
field stays absent. It appends a concise summary comment on the Story naming
the verdict, outline version, commits checked, and whether the Story
description was updated, and prints or returns the updated record. The
description-updated outcome ends when that command returns.

`proposed` requires `checking` or `waiting`, a pending draft owned by this
Story, and no `recheckCommits`, and moves the record to `waiting`. `not-now` requires `waiting` and
that draft. It discards the draft and moves the record to `settled` at the
latest outline version with `verdict: "not-now"`, leaving the outline and
every Story description unchanged, and appends the same summary comment.
`issue effort outline draft discard` and `DELETE .../outline-draft` on the
Story-owned draft are the same write. `yes` requires `waiting` and that
draft. It publishes the draft as outline version N+1, removes the draft, and
moves the record to `reconciling` with `version: N+1`.
`issue effort outline draft approve` and `POST .../outline-draft/approve` on
the Story-owned draft are the same write. Each refuses a status it does not
accept, naming both.

A check run that ends `finished` while the record is `waiting` holds for the
human's answer. A check run that ends while the record is still `checking`
with no `recheckCommits`, or ends other than `finished`, moves the record to
`failed` with `failure: { phase: "check", reason }`. `issue story view` and
the Story API show the record (`status`, `queuedAt`, `verdict`, `version`,
`commits`, `recheckCommits`, `conversationId`, `reconcilerConversationId`,
`descriptionUpdated`, `failure`).

After **Yes**, the server starts `issue-tracker-reconciler` (`outlineRole`
`reconciler`) on the Effort's `decomposition` channel once the check
conversation has no live run: right away when Yes came from
`POST .../outline-check/yes` or `POST .../outline-draft/approve` while that
session was idle, otherwise when the check run ends. The launcher's pass
also starts it for a `reconciling` record with no `reconcilerConversationId`
whose check conversation has no live or starting run, so a CLI Yes or a
restart still reconciles. Its first prompt states `Effort`, `Version` (N+1),
`Root` (the Story's work root), and `Tasks` (the record's `taskIds`), with no
`Story`, so every open Story on that work root is in scope. The reconciler
conversation id is stored on the record before its run starts. The
reconciler rewrites each open Story on that work root that the change
touches, skips merged Stories, and stamps `coversOutlineVersion` N+1 on each
rewritten Story, its open Tasks, and each Task named in `Tasks`. Other open
work roots on the Effort stay `behind`.

When the reconciler's run ends `finished`, the record moves to `settled`
with `verdict: "yes"` at N+1, and the summary comment is appended; a record
with `recheckCommits` returns to `checking` instead (Same-Story folding). The
commit-sync handling claims that run end, so it is not a placement chain
step, plan polish does not run, and no coordinator starts or resumes. A
reconciler that fails to start, or whose run ends other than `finished`,
moves the record to `failed` with `failure: { phase: "reconcile", reason }`.

A `failed` record recovers through `retry` or `dismiss`.
`issue story outline-check retry <storyId>` (`POST /api/issues/:storyId/outline-check/retry`,
empty body) accepts only `failed` — refusing any other status (naming both),
a Story with no check, a `failed` record with no recorded `failure`, or a
`reconcile` failure with no recorded `version`. It clears `failure` and
re-runs the failed phase: for `phase: "check"`, the record returns to
`checking` and resumes its recorded `conversationId` or opens a new check
session when that conversation is archived or absent; for
`phase: "reconcile"`, the record returns to `reconciling` with
`reconcilerConversationId` cleared and restarts the reconciler at the
recorded `version`. On HTTP the server starts the phase right away; on CLI
the launcher's pass starts it. `issue story outline-check dismiss <storyId>`
(`POST /api/issues/:storyId/outline-check/dismiss`, empty body) accepts only
`failed` — refusing any other status (naming both) or a Story with no check.
It discards any pending outline draft owned by that Story (leaving drafts
owned by other checks untouched), clears `failure`, settles the record with
`verdict: "dismissed"` at its recorded version (or the Effort's latest
outline version when none was recorded) without changing the outline, and
appends the summary comment.

<a id="standards-assessment"></a>

**Standards assessment.** `POST /api/projects/:projectId/reviews/:reviewId/submissions`
accepts optional `assessStandards: true` and `summary`. The review
must have a Story source and the Project must have a `codingStandards` doc;
otherwise the request is refused. The submission then records `standards`:
`status` `assessing`, `proposals` `[]`, and `doc` copied from that Project ref
(`{ type: "attachment", name }` or `{ type: "workspace", path }`). The server
starts [`issue-tracker-standards-assessor`](agents/issue-tracker-standards-assessor.md)
in a review-channel conversation on the review, working directory the checkout
the review reads (its own when that directory is live, otherwise the Story
worktree), and stores that conversation id on `standards.conversationId`. The
run starts alongside tasking and does not wait on it. Its prompt carries the submission's frozen thread ids
(resolved or still open), the summary, the snapshotted doc, and, for each
anchored commit, the Task whose `commits` contain that sha, that Task's Story,
the Story diff, and the commit diff.

`issue review standards set <reviewId> <submissionId> <file>` reads
`{ proposals }` from the file. Each proposal has `id`, `section`, `before`,
`after`, `rationale`, and `threadIds`. `before` is empty for an addition and
`after` is empty for a deletion. `rationale` is one line. `threadIds` are a
subset of the submission's threads. The command moves `assessing` to `ready`,
or to `noGaps` when `proposals` is empty. A run that ends while status is
still `assessing` moves it to `assessFailed` and records `error`.
`POST /api/projects/:projectId/reviews/:reviewId/submissions/:submissionId/standards/retry`
with an empty body re-runs the failed phase: a fresh assessor run from
`assessFailed`, or a resumed apply from `applyFailed`. Either is refused with
`conflict` while the assessor conversation still has a run. Each assessor
conversation is listed among the review's agent runs with role
`issue-tracker-standards-assessor`.

`PATCH /api/projects/:projectId/reviews/:reviewId/submissions/:submissionId/standards/proposals/:proposalId`
with `{ decision?: "accepted" | "rejected" | "iterate" | null, editedAfter?: string | null, feedback?: string | null }`
records a human decision, an inline edit of `after`, or the Iterate feedback
draft on one proposal and returns the review. At least one key is required;
`null` clears that field and an absent key leaves it as stored. Setting one
does not change the others, so `feedback` stays while another decision is
chosen. The request is refused unless the assessment is `ready`, refused on a
withdrawn proposal, and `editedAfter` is refused on a proposal whose `after`
is empty.

`POST /api/projects/:projectId/reviews/:reviewId/submissions/:submissionId/standards/submit`
with an empty body submits a `ready` group, clears any `error`, and returns
the review. It is refused unless every proposal that is not withdrawn is
accepted, rejected, or `iterate` with `feedback` that is not blank, and
refused when `doc` is workspace-backed.

When any proposal is `iterate`, the assessment moves to `iterating` and
nothing is applied. The server sends every proposal (`after` is `editedAfter`
when present, `decision`, and trimmed `feedback` on `iterate` proposals) to
the assessor conversation, or to a new assessor conversation with the
first-pass inputs when the recorded one is missing or archived. The pass does
not create a submission; it is refused with `conflict` while the assessor
conversation still has a run. `issue review standards iterated` reads
`{ outcomes, added }`. Each `iterate` proposal has exactly one outcome
`{ id, kind, proposal, reply? }`, where `proposal` is
`{ section, before, after, rationale, threadIds }`:

- `revise` replaces that proposal's text and clears its `decision`,
  `editedAfter`, and `feedback`.
- `push-back` requires `proposal` equal to the text sent and clears
  `decision` and `feedback`.
- `withdraw` requires `proposal` equal to the text sent, clears `decision`
  and `feedback`, and sets `withdrawn: true`. A withdrawn proposal takes no
  decision and is never applied.

Each outcome stores the sent feedback as `sentFeedback` and replaces `reply`,
clearing it when the outcome has none. `added` items
`{ id, section, before, after, rationale, threadIds, reply? }` are appended
undecided under new ids. Other proposals stay as they were. The command moves
`iterating` back to `ready`. A report that misses an `iterate` proposal, names
any other proposal, or fails these rules is refused, and the refusal fails the
pass. A failed pass, including a run that ends while status is still
`iterating`, moves the assessment back to `ready` with its pre-pass proposals
and records `error`.

When no proposal is `iterate` and any proposal is accepted, the assessment
moves to `applying` and the server resumes the assessor conversation with the accepted
proposals (`editedAfter` in place of `after` when present); that is refused
with `conflict` while the assessor conversation still has a run. The assessor
merges them into the full doc and writes it with `issue project attach --replace`,
and reports with `issue review standards applied <reviewId> <submissionId>`,
which moves `applying` to `applied`. A pure addition is inserted at `line`,
the end of its section in the doc as it reads at apply time. A run that ends while status is still
`applying` moves it to `applyFailed` and records `error`. When every proposal
that is not withdrawn is rejected, submit moves the assessment straight to
`applied` without resuming the assessor.

Humans record `resolved`, `unresolved`, `dismissed`, `reopened`, or
`converted`, with an optional reply `body`, via
`POST /api/issues/:reviewId/threads/:threadId/events` with
`{ event, body?, name? }`. A `body` appends a reply in the same write.
Humans record `included` or `excluded` on that same route with no `body`;
the route calls `setThreadInclusion`. The route is review-only and stamps
`by.role` as `human`. `dismissed`,
`reopened`, and `converted` are human-only; there is no CLI for them. The
thread keeps its question and answers. Surfaces show the conversion as a
system event credited to the converting human
(`{name} converted this question to a review comment`, using `by.name` or
`by.role`), not as a researcher reply. `issue view --comments` prints that
sentence indented under the thread's replies. After conversion the thread
offers Resolve and Unresolve (unless GitHub owns it, below), shows a Task chip when linked, and counts
toward Submit when ready. The researcher is not resumed for that thread
again. Only humans resolve or unresolve, and there is no CLI for either. An
agent that addresses a thread links its Task or replies; the reviewer
resolves.

**GitHub-owned threads.** An anchored root whose `source.kind` is `github` —
mirrored from a pull request review thread, or published there — is resolved
and unresolved only on GitHub. The route refuses `resolved` and `unresolved`
on it, and the UI offers no Resolve or Unresolve. Each PR comment mirror pass
reads every review thread's `isResolved` and, where the tracker state
differs, appends `resolved` or `unresolved` with `by.role` `github`. An
unanchored GitHub root (a conversation comment or review summary) has no
GitHub resolution and stays resolvable by a human in the tracker.

**Outdated (`outdated`).** Read-time only — never stored in `comments.jsonl`.
Present on a line anchor when the anchored line or range at
`anchor.commitSha` differs from the same path at the issue's head commit
(Task: last commit in its series; Story: last commit rolled up from
descendant Tasks; no commits on the issue → outdated). A file anchor is
outdated only when that path no longer exists at the head commit; a content
change at the path leaves it current. Omitted on
unanchored comments and on current anchors. `issue view --comments` appends
` (outdated)` after the location on outdated anchored roots; the HTTP
comments payload carries the boolean field instead.

Malformed lines are skipped into `problems` on read, never thrown.

## Service layer

`app/server/services/issues.ts` is the **sanctioned writer** of issue metadata
and prose under `issues/`, shared by the HTTP routes and the CLI.
`app/server/services/attachments.ts` is the sibling writer for
`issues/<id>/attachments/` (per-file get/put/remove share the same `serialize`
chain; `listAttachments` does not). All misconfiguration is prevented here, so
no consumer can persist a broken file.

### Writer contract

- `list()` — scans `issues/*/`, reads each `issue.json` (plus presence of
  `description.md`/`comments.jsonl`), runs `derive()`, and returns issues + derived
  state + all `problems`. Malformed dirs/files and malformed comment lines are
  collected into `problems`, never thrown.
- `read(id)` — returns one issue with its `description` and a content `version`.
- `create(input)` — generates the id/slug (with collision suffix) and
  timestamps, links `partOf`, and writes the dir + `issue.json` +
  `description.md`.
- `update(id, patch)` — **partial merge**, never a blind overwrite; bumps
  `updatedAt`. The mergeable fields are `title`,
  `needsAttention`/`attentionReason`, `archived` (work root / Story / Task;
  cascades to
  descendants — see [Archived visibility](#archived-visibility)), `partOf`, the
  kind-specific fields (`status`/`commits`/`noDiff`/`model` for a Task;
  `branchName`/`stackedOn`/`prUrl`/`merged`/`review` for a Story), `labels`
  (Project catalog; Story assignments — see [Project labels](#project-labels)), and `description`
  (written to `description.md`). Catalog remove/clear cascades strip matching
  assignment ids project-wide in the same write; catalog rename retargets
  matching assignments in that same write. Clearable fields are removed
  when patched to `null`. A patch that names a field not valid for the issue's
  kind is rejected.
- `remove(id)` — deletes the issue and its containment subtree, repairing every
  surviving reference into it (see [Deletion policy](#deletion-policy)). Exposed
  over HTTP as `DELETE /api/issues/:id` and via `issue <kind> delete`.
- `appendComment(id, CommentInput)` — appends one JSONL line to
  `comments.jsonl` with server-stamped `id` and `at` (`issue story|task|review comment`
  and `POST /api/issues/:id/comments` share this path). `CommentInput` is the
  stored shape minus `id` and `at` — `{role, name?, body, type?}` plus optional
  `replyTo` and/or `anchor`; see [`comments.jsonl` message shape](#commentsjsonl-message-shape).
  `requestHuman` / `humanDone` / `reportRuntimeFailure` / `reportReversal` /
  `askReviewQuestion` (`app/server/services/human-handoff.ts`) are the store
  operations behind `issue story request-human`, `issue story human-done`,
  `issue story report-runtime-failure`, `issue story report-reversal`, and
  `issue story ask-review-question`.
  `POST /api/stories/:id/human-done` calls `humanDone`.
  Append-time validation refuses invalid `replyTo`, `anchor`, and `commitSha`
  values.
-   `appendThreadEvent(reviewId, threadId, input)` — appends a thread event, and
  a reply when `body` is set, in one write on a review. Refuses a non-review, a
  `threadId` that is not a thread root, `resolved` or `unresolved` from a
  non-human or on a GitHub-owned thread, dismiss, reopen, or convert from a non-human,
  dismiss or reopen on a review thread (including one already converted),
  convert unless the thread is an open question, resolve or unresolve on a
  question thread, and `researcher-session` without `conversationId` or on a
  review thread.
  `POST /api/issues/:reviewId/threads/:threadId/events`
  stamps `by.role` `human` and calls this path, except `included` and
  `excluded`, which call `setThreadInclusion`.
- `setThreadInclusion(reviewId, threadId, included, by)` — appends `included`
  or `excluded` with no reply. Refuses a question thread, a thread with a
  linked Task, and a thread that is not open. The thread-event route calls
  this for `included` and `excluded`. `issue comment <reviewId> --reply-to
  <threadId> --include on|off` calls it and posts no body.
- `editComment(id, commentId, { body, role, name? })` — appends a
  `comment-edit` when that comment is editable (see
  [`comments.jsonl` message shape](#commentsjsonl-message-shape)).
  `PATCH /api/issues/:id/comments/:commentId` stamps `role` `human` and
  calls this path. `issue comment --edit` passes the CLI `--role` and
  `--name`.
- `readComments(id)` — reads/parses `comments.jsonl`, skipping malformed lines into
  `problems`. An issue with no comment log returns empty messages and threads.
  `threads` is the derived view (`rootId`, `kind`, `state`, `readyToTask`,
  optional `linkedTaskId`, `researcherConversationId`, and `converted`).
- Attachment bytes (`attachments.ts`): `listAttachments` / `getAttachment` /
  `putAttachment` (unique name on collision) / `removeAttachment` — see
  [Attachments](#attachments). Not part of `read(id)` payloads.
- `pushStory(storyId)` (`app/server/services/push-story.ts`) — shared Story
  branch push operation behind `issue push <storyId>`,
  `issue story push <storyId>`, and `POST /api/issues/:id/push`; returns
  `{ storyId, branchName, pushedCommitCount }`. Refuses in guest mode
  (`403 guest`) before git or `gh`, refuses missing ids (`404 not_found`),
  and refuses non-Stories, merged Stories, Stories without a `branchName`,
  missing Project workspace, missing local `refs/heads/<branchName>`, or
  missing `origin` remote (`400 validation` naming what is missing). Refuses
  a Story on a superseded work root with the [superseded refusal](#superseded-work-roots)
  before any git command. Refuses with `409 conflict`
  (`reason: "push-ancestor-unpushed"`,
  `ancestorStoryId`, message `Push <ancestorStoryId> first`) when
  `pushBlockedByStoryId` is set. Runs plain `git push -u origin <branchName>`
  in the Project workspace (never force-pushes), maps non-fast-forward
  rejections to `409 conflict` (`reason: "push-diverged"` with local
  pull/rebase guidance), and surfaces other git failures as `git-failed`
  (`502`) / `git-missing` (`503`). Refreshes recorded PR facts via
  `refreshRecordedPrFacts` on success when `prUrl` is set. Never sets
  `needsAttention`.
- `mergeStory(id, opts?)` (`app/server/services/merge-story.ts`) — shared
  Story pull-request merge behind `issue merge`, `issue story merge`, and
  `POST /api/issues/:id/merge`. Refuses unpushed commits before any `gh` call
  per [Project merge policy](#project-merge-policy).

### Cross-cutting guarantees

- **Validate-at-write.** `create`/`update` run the integrity checks against the
  *prospective* state and refuse any write that would introduce a `problem` — a
  bad or missing `partOf`/`stackedOn` referent, a referent of the
  wrong kind (a Task's `partOf` must be a Story, a Story's a work root, a work
  root's a Project; a `stackedOn` must be a Story), a `stackedOn` in a
  different work root, a cycle-inducing `stackedOn`, or a Story `labels` id
  absent from
  the containing Project catalog. On failure the CLI exits nonzero with a clear
  message and HTTP returns 4xx with detail.
- **Read-time validation.** Hand-edited or out-of-band files are still validated
  on read and surfaced as `problems`; they never crash a read. A directory whose
  `issue.json` id disagrees with the directory name is reported as a problem.
- **Serialized writes.** A single in-process promise chain serializes all writes
  in one process. Cross-process writers take `<issuesDir>/.store.lock` (body
  `{ pid }` JSON) via exclusive create; a live foreign holder is waited out with
  no deadline, a dead or malformed holder is removed and retried. `serialize`
  holds that lock for its whole callback; `list` holds it only around
  `ensureMigrations`; `read` holds it for the whole call (including
  `ensureMigrations`, `issue.json`, and `description.md`) so the returned pair
  and `version` match one publish. Write paths refuse a read-only store before
  acquiring the lock when `ISSUE_TRACKER_STORE_READ_ONLY=1` and
  `ISSUE_TRACKER_GUEST` is not `1`. That refusal covers issue writes,
  migrations, reviews, review marks, and attachments. `ISSUE_TRACKER_GUEST=1`
  allows those writes even when the read-only flag is also set. Either flag
  skips the boot-time agent-stack record sweep and the store backup snapshot
  driver.
- **Change detection.** `read` returns a `version` (a hash over `issue.json` +
  `description.md`) so the UI can detect out-of-band edits to the open issue.
  `comments.jsonl` and `attachments/` are deliberately excluded from the version so
  comment appends and attachment uploads/deletes do not trip the external-edit
  banner.

### Deletion policy

Deleting an issue must leave the remaining graph valid — no dangling
`partOf`/`stackedOn` and no new problem. `remove()` computes the
outcome with the pure, filesystem-free `planDeletion()`
(`app/server/services/deletion.ts`), validates the prospective surviving set,
and only then persists repairs and removes directories, so a deletion that could
not leave the graph valid is refused without side effects.

**Cascade by deleted kind (the `partOf` containment closure — the "delete
set"):**

- **Task** — removes only that Task (Tasks have no children).
- **Story** — removes the Story and every Task `partOf` it.
- **Work root** — removes the root, every Story `partOf` it, and every Task
  `partOf` those Stories (transitive).
- **Effort** (`issue effort delete`) — removes the Effort directory: its idea,
  notes, outline versions, drafts and mockup bundles, and every work root, Story,
  Task, and Review it contains.
- **Project** — removes the Project and its entire subtree: every Effort and
  work root `partOf` it, every Story in those roots, and every Task `partOf`
  those Stories (transitive). Deleting a Project therefore
  discards all of its work; the UI gates this behind a confirmation dialog that
  names the contained-issue count.

**Foreign-reference resolution.** After the delete set is computed, every
surviving issue (across all Projects, not just descendants) is scanned for edges
into it, and each edge type resolves deterministically:

| edge into delete set | resolution |
| --- | --- |
| `partOf` | Cannot survive — the referrer is itself contained, so it is already in the delete set. No repair needed. |
| `stackedOn` (a deleted Story; always same work root) | **Splice**: repoint the surviving Story to the deleted story's own `stackedOn`, walking up until a surviving Story, or absent (forks the Project trunk) if none. The next read re-derives `mergeBase` from the new topology (see [stacked-PR merge model](#the-stacked-pr-merge-model)). Preserves the stack minus the removed node. |
| `stackedOn` → a deleted Task or work root | Impossible — `stackedOn` only ever references a Story. |

`issue:` cross-links inside `description.md` are freeform Markdown, not
validated relationships, so they are left untouched.

Deleting an issue removes its whole directory (`rmSync` recursive), so any
`attachments/` under that directory go with it — both imperative `remove` and
`apply` prune. There is no separate attachment-cascade step.

When the delete set includes a Story that still has a worktree, `remove()`
attempts the same safe removal as `issue story worktree remove` (never
`--discard`). An unsafe refusal leaves the checkout on disk and does not
fail the deletion; the CLI names each
retained path so a human can clear it by hand. Other removal failures
still fail the caller. A review in the delete set drops its detached
checkout; a guest keeps a live one and reports that path as retained.

A locked worktree is absorbed the same way. When the directory is still on
disk and `git worktree list --porcelain` marks that path `locked`, removal
throws `IssueError` code `conflict` with message
`worktree remove refuses Story "<id>": worktree is locked` before
`git worktree remove` runs. `discard` does not override a lock, so delete
still succeeds and the checkout stays.

**Invariant.** After `remove()`, `list().problems` gains no new
dangling-reference, wrong-kind, or cycle problem — guaranteed by construction in
`planDeletion()` and re-validated against the surviving set before any write.

## Attachments

Opaque files that travel with an issue (e.g. Cursor Canvases as `.tsx`, images,
small fixtures, Project supporting docs). Owned by
`app/server/services/attachments.ts`, a sibling writer whose per-file
get/put/remove share the same `serialize` chain as `issues.ts` writes;
`listAttachments` is unsynchronized.

**Kinds.** Attach / list / download / detach on every kind with the attachments
capability. Unknown ids are refused. An Effort is not an attachable issue:
its idea files live under `idea/` (see `issue effort idea`) and its
[outline mockups](#outline-mockups) under `outline/`. Issue detail shows the
attachments panel on every attachable kind.

**On-disk.** `issues/<id>/attachments/<basename>` — no manifest; metadata is
filename + size + mtime, with MIME inferred from the extension
(`application/octet-stream` when unknown).

**Limits.** Path-safety only: reject empty names, `.`, `..`, `/`, `\`, null
bytes, and any name that is not a plain basename. No extension allowlist.
**25 MiB** max per file (`MAX_ATTACHMENT_BYTES`).

**Unique names.** `putAttachment` stores under a collision-free basename: the
requested basename when free, otherwise `{stem}-{n}{ext}` with the smallest
`n ≥ 2` not already taken (stem + last extension). `putAttachment` never
overwrites an existing file. Outline mockup files are not attachments:
`replaceOutlineAttachment` creates or overwrites one in the Effort's
`outline/` directory at the exact basename, because a suffixed bundle name
would read as another direction.

**Replace.** `replaceAttachment` overwrites bytes at the exact requested
basename and refuses when that file is missing. `issue project attach
<projectId> <file> --replace` and `POST /api/issues/:id/attachments?replace=true`
(multipart `file`; basename = uploaded filename) call it. Replace does not
change `supportingDocs` refs that already point at that attachment name.
Removal is explicit (`removeAttachment` / `issue <kind> detach` / `DELETE`).
There is no rename verb — attach under the desired basename and detach the
old name, or use replace when overwriting in place.

**HTTP** (thin adapter over the service; payloads are not embedded in
`GET /api/issues/:id`):

| method | path | behavior |
| --- | --- | --- |
| `GET` | `/api/issues/:id/attachments` | list metadata |
| `POST` | `/api/issues/:id/attachments` | multipart `file` upload; requested name = basename of uploaded filename; on collision store under a unique name; `201` returns the stored name; `?replace=true` overwrites that exact basename and returns `200`, or `404` when missing |
| `GET` | `/api/issues/:id/attachments/:name` | download bytes + `Content-Type` |
| `DELETE` | `/api/issues/:id/attachments/:name` | remove one file |

**Description links.** Issue-local relative Markdown only. A link like
`[foo](foo.tsx)` means that issue's `attachments/foo.tsx`. Arbitrary external
workspace paths remain forbidden. Convention + docs/skills only — there is no
integrity check that the linked file exists.

**`apply`.** Never creates, updates, or deletes attachment bytes (same seam as
`comments.jsonl`). Rewriting `description.md` via apply leaves attachments
untouched; only deleting the issue (or apply-pruning it) removes them.

## Validation captures

Files the runtime validator stores on the Story or Task it checked, apart
from [attachments](#attachments). Owned by
`app/server/services/validation-captures.ts`.

**Kinds.** Story and Task only. `attachValidation` refuses every other kind.

**On-disk.** The item directory's `validation/<basename>`, beside
`attachments/`. No manifest; metadata is filename + size + mtime, with MIME
inferred from the extension. The same path-safety rules and **25 MiB** limit
as attachments apply. A taken basename is kept; the new file is stored under
`{stem}-{n}{ext}` with the smallest `n ≥ 2`.

**CLI.** `issue attach <itemId> --validation <file>` (and the `story` / `task`
aliases) reads `<file>`, stores it, and prints the stored basename.
`issue attachments` and `issue detach` do not see these files. `issue view`
lists them under `Validation:` when the item has any.

**HTTP** (read-only; the CLI is the write path):

| method | path | behavior |
| --- | --- | --- |
| `GET` | `/api/issues/:id/validation` | list metadata |
| `GET` | `/api/issues/:id/validation/:name` | download bytes + `Content-Type` |

**Detail.** A Story or Task overview shows the captures in a Validation
section when the folder is non-empty. The Effort page does not show
validation.

## Outline mockups

Accepted mockup directions stay runnable on their Effort as replay bundles in
the Effort's `outline/` directory. Every `outlineId` below is an Effort id.
Services: `outline-attachments.ts` (names), `replay-bundle.ts` (bundle
layout), `outline-replay-tree.ts` (restore, pack, author run),
`outline-storybook.ts` (leases, routing), `mockup-author-session.ts`, and
`outline-captures.ts`. Agents drive them with `npm run outline-mockups --`
from `app/`; `--help` lists the commands.

**Names.** An Effort's `outline/` directory holds three file shapes: a live replay bundle
`mockup-<directionId>.tar.gz`, a hidden backup
`mockup-<directionId>.backup.tar.gz`, and a held capture
`mockup-<directionId>-<stateSlug>-<viewport>.png` (`viewport` is `phone` or
`desktop`). `<directionId>` is a slug. The accepted directions are the live
bundles; backups and captures are not directions.

**Bundle.** A gzip tar of one direction. Its root holds `harness.json`,
`package.json`, the Vite config file when `harness.json` names one (at its path
under the tree root), and that direction's story and support files. It has no
`node_modules` and no dot entries. The 25 MiB attachment limit applies.

**Draft mockups.** Directions already on the outline are recorded once, on
the first pack while a draft is unpublished, as the ones that predated the
draft. Discarding the draft writes every backup back onto its live bundle
and deletes the backup. Publishing the draft keeps the rewritten live
bundles, deletes the backups, restores the replay tree from those packed
bundles, and captures phone and desktop PNGs of every packed direction
(`captureOutlineDirections` with `fromPack`). The PNGs are stored in the
Effort's `outline/` directory as `mockup-<directionId>-<stateSlug>-<viewport>.png` and are not
directions. The restore drops a failed edit. Draft update and an
outline-check `yes` publish. Draft discard drops the draft.

**Replay tree.** One per Effort at `outline-mockups/<outlineId>/tree/`, a
peer of `issues/` (never in the store). It is laid out like the planning
scratch: the shared `harness.json` and `package.json` at its root and one
folder per direction. `restoreOutlineTree` replaces each accepted direction's
folder and rewrites the shared pair from the bundles. Paths under the tree a
bundle was packed from, read off that direction's `storiesGlobs` entry, move
under this tree. Stories globs keep every direction folder present in the
tree, and dependencies are the union. Other folders and installed packages
stay. Restore then runs `npm install --ignore-scripts --cache <tree>/.npm` in
the tree. `packOutlineTree` overwrites every accepted direction's live bundle
from the tree, all built and size-checked before the first write. While a
pending draft exists, that pack also writes every direction folder the
tree's harness lists. The
first time it replaces a live bundle that predated the draft, it saves the
previous bytes as `mockup-<directionId>.backup.tar.gz` and later packs in
that draft leave the backup unchanged. A direction the draft added has no
backup. A pack that then stops leaves the rewritten bundles and the backups
on the outline.
`authorWorkspace(outlineId, conversationId)` is that replay tree when the
Effort holds live bundles, and `conversationId`'s planning scratch otherwise.
`dropOutlineDirection(outlineId, directionId)` removes the live bundle with
`removeOutlineAttachment` and deletes that direction's folder from the tree.
`harness.json`, `package.json`, and every other direction stay, so a running
Storybook updates in place. `acceptOutlineDirection(outlineId, directionId,
issueId)` saves that direction's bundle from the replay tree into the
Effort's `outline/` directory when the direction is already accepted or
`issueId` is the Effort. Deleting the Effort stops its Storybook and deletes
`outline-mockups/<outlineId>/`.

**Author run.** `noteAuthorRun` records `running`, `failed`, or `clean`; no
record reads `clean`. Restore is refused while `running` and leaves the run
`clean`. The mockup author's successful return calls `packOutlineTree` before
the author is idle, then the run reads `clean`. A return that stops without
a pack reads `failed`.

**Leases.** One loopback Storybook serves an Effort. It runs while a lease is
held and stops on the last release. `acquireViewerLease` is the human session:
one per Effort, held until released. It returns the Effort's public
`/outline-mockups/<outlineId>/`. `acquireCaptureLease` is an
agent screenshot: it ends with its process and returns the loopback URL. A
start restores a `clean` tree that has bundles. A `running` or `failed` run
keeps the tree as it is, and only installs. A failed install or start leaves
the bundles and tree as they are and throws `MockupCommandFailure` with the
command and its output tail.

**Routing.** Storybook starts under the Effort's `/outline-mockups/<outlineId>/`
prefix. That prefix proxies to the Effort's live Storybook, or shows the
stack-down page, linking back to the Effort's Outline stage, while it is
stopped. `/mockups/<conversationId>/` serves only that conversation's
planning scratch stack.

**Mockup author session.** The Effort's `mockups` session continues the
mockup author the Effort's planning conversation delegated to. The first
time that conversation runs an `issue-tracker-mockup-author`, at any depth, a
`mockups` session is created with `outlineRole` `mockup-author`, the
author's `agentId`, and `delegatedFrom` naming the planning conversation; an
earlier open `mockups` session on the Effort is archived. The session has no
store of its own: it runs that agent on the planning conversation's nested
store, so a human prompt there and a delegate `resumeId` drive one agent, and
a failed resume is refused rather than replaced with a fresh agent. Its
handle is released as soon as its run settles, so a later delegated resume
never meets a stale handle. Each delegated run of the author appends its
prompt when it starts and the author's text, thinking, and tool calls when
it ends, so the session's transcript is the author's one conversation in
order. The Effort's shared live run keeps a human prompt and a delegated run
from overlapping. The Outline stage's Conversations reach the session, and
its **Launch Storybook** dialog starts, opens, and stops the stack.

**Captures.** `captureOutlineDirections(outlineId, { fromPack })` captures
phone and desktop PNGs of every accepted direction under a capture lease and
returns `{ directionId, stateSlug, viewport, pngPath }[]`, each `pngPath`
named as a held capture under `outline-mockups/<outlineId>/captures/`.
`fromPack` restores the packed bundles first, dropping a failed edit. Without
it, a `failed` run is refused, the tree is left alone, and no PNG is written.
A run replaces the previous run's PNGs only when every capture succeeds.
Publishing an append draft uses `fromPack` and then stores each returned PNG
in the Effort's `outline/` directory at that held-capture basename.

## Issue change

Read-only git in the Project `workspace` (see [Read-only git from the
server](#read-only-git-from-the-server-agents-write)) computes an issue's
code change from recorded Task `commits`, never from a branch tip.

**Task.** A Task's change is the patch over its own commit series:
`git diff <first>^..<last>` where `first` is the oldest element of
`commits` and `last` the newest. An empty series (or a `noDiff` Task)
returns an empty change. The response lists every commit in the series with
its subject.

**Story.** A Story's change is the three-dot patch of what that Story
lands on its derived `mergeBase` (the same value as
`issue story get <id> mergeBase`): `git diff <mergeBase>...<last>`,
with `--shortstat` on the same range. `last` is the last recorded
own-Task commit in implementation order — each own Task contributes
its full series, oldest-first within the Task and Tasks in sibling
order. Stacked Stories are not included. The loaded response lists
that recorded Task timeline, not the range endpoints.

When derived `mergeBase` is unset, the change is empty with reason
`no-merge-base` and no range is computed. When mergeBase is set but
no own-Task commits contribute, the change is empty with reason
`no-descendant-commits`. Tasks with no commits and `noDiff` Tasks
contribute nothing.

Before computing the patch, every consecutive pair in that flattened
list must be adjacent on the first-parent history
(`git rev-list --count --first-parent A..B === 1`); otherwise the
change is refused as non-contiguous. A merge commit whose first
parent is the previous waypoint passes; an unrecorded first-parent
commit between waypoints fails.

**Work root.** Work root change is not supported; open a Story or Task instead.

**HTTP** (thin adapter over `readIssueChange` / `readIssueChangeFile`):

| method | path | behavior |
| --- | --- | --- |
| `GET` | `/api/issues/:id/change` | loaded patch + stats, or empty / fault envelope |
| `GET` | `/api/issues/:id/change/file?sha=&path=` | file contents at an explicit recorded sha |

Per-file reads take an explicit `sha` query parameter (for anchors later);
Task file access is limited to the Task's recorded shas (head today).

**Story review commits.** `GET /api/projects/:projectId/reviews/commits?storyId=<storyId>`
(with conditional `ETag` / `If-None-Match`) and
`GET /api/projects/:projectId/reviews/:reviewId/commits` (when the review
targets a Story) return `{ mergeBase, mergeBaseRef, tip, commits }` for the
Story's own recorded Task commits. Each commit summary carries
`{ sha, subject, author, authoredAt, files, additions, deletions, unpushed }`.
`unpushed` is `boolean`, derived in the Project workspace from local git refs
only through the shared unpushed-commit reachability rule (see
**Story `worktree`** under [Derived state](#derived-state)): `true` when the
commit is not reachable from any existing local remote ref among
`origin/<branchName>`, `<branchName>@{upstream}`, `origin/<mergeBase>`, or
`origin/<trunk>`, and `false` for commits on a merged Story or in a repository
without an `origin` remote (and for a PR-only review without a Story). Story
review commit reads resolve `mergeBaseRef` and `unpushed` from local git refs
only and do not run `git fetch`. The `ETag` incorporates the store snapshot
version, Story tip, and local remote-ref state read from the per-workspace
git-facts cache (`app/server/services/git-facts.ts`) so pushing or updating
remote refs invalidates a cached `304`, while a poll with unchanged refs
launches no git and returns `304`. Story review commit reads also read
per-commit `unpushed` state through that cache.

## `apply` doc format

`apply` (`app/server/services/apply.ts`, schema in `apply-schema.ts`) is the
**declarative writer**: it reconciles a subtree from one nested YAML doc,
complementing the imperative one-shot verbs. A doc is either the **effort
form**, which owns one work root in an existing Effort, or the **story form**,
which owns one existing Story's Task list. Authoring guidance lives in
[issue-tracker-authoring](skills/issue-tracker-authoring/SKILL.md); this section
is the format + semantics reference.

### Shape

Every nest uses a single key — `children:` — and every `children:` entry
carries an explicit `kind`. Root nodes omit `kind` (the form key `root` /
`story` implies it). Allow-lists: work root → `story`; Story →
`task | story`. Under a Story, `kind: story` means a stacked Story (`stackedOn`
that Story, `partOf` the same work root as the fork point).

```yaml
# Effort form: reconciles one work root in an existing Effort.
project: my-product        # existing project id (reference)
effort: my-effort          # existing effort id (reference)
root:
  id: my-root              # created on first apply; id is the title
  children:
    - kind: story
      id: base-story       # unstacked -> the root's mergeBaseOverride or trunk
      title: Base Story
      description: |
        This unit's full prose.
      children:
        - kind: task
          id: first-task
          title: First task
          description: |
            The outcome this commit lands, plus its seams and contracts.
        - kind: story      # stacked on base-story; partOf my-root
          id: follow-up
          title: Follow-up
          children:
            - kind: task
              id: follow-up-task
              title: Follow-up task
```

```yaml
# Story form: reconciles just my-story + its tasks. The Story must already
# exist in a work root of an Effort in that Project.
project: my-product        # existing project id (reference)
story:
  id: my-story
  title: My Story
  children: [ ... ]        # kind: task only
```

- **Form by root key.** String `project` + string `effort` + object `root` is
  the effort form; string `project` + object `story` is the story form. Any
  other doc is refused with `apply doc must be the effort form (project +
  effort + root) or the story form for a Story inside an Effort (project +
  story)`.
- **Effort form.** The Effort must already exist and belong to that Project. A
  missing Effort is refused, and the error names the doc shape
  (`project + effort + root`). The doc upserts that work root and its Stories
  and Tasks. A new root's merge base and merge policy are the Effort's at
  mint time; an existing root keeps the settings it was minted with. The root
  has no title or description in the doc.
- **Story form.** The Story must already exist inside a work root of an
  Effort; any other target is refused with `"<id>" is not a Story inside an
  Effort; new work goes in an effort-form apply doc (project + effort + root)`.
  `issue story append` takes the same doc and applies the same refusal.
- **Deletions are opt-in.** Stories and Tasks the doc omits within the
  declared root are deleted only with `--allow-deletions`; without it,
  `apply` refuses, names each issue it would delete, and writes nothing. A
  done Task or one with recorded commits is never pruned, even with the
  flag; remove it with `issue task delete <id>` first.
- **`children:` + `kind` only.** `children:` is the only nest key. Every entry
  under it declares `kind`. Legacy nest keys (`epics:`, `stories:`, `tasks:`,
  `stacked:`, `branches`, `commits`) fail as ordinary strict unknown keys.
- **Inferred `partOf`.** A Task's is its Story; a Story's is the work root. A
  stacked Story (`kind: story` under another Story) stays `partOf` that same
  work root — not the fork-point Story. Never written in the doc.
- **Inferred `stackedOn`.** A Story nested under another Story's `children:`
  with `kind: story` forks from it; a Story directly under the root's
  `children:` is unstacked (derived `mergeBase` = the root's
  `mergeBaseOverride` or Project `trunk` — see
  [stacked-PR merge model](#the-stacked-pr-merge-model)). Never written in the
  doc.
- **Order groups stay separate.** Under a Story, Task `order` and stacked-Story
  `order` renumber independently (YAML interleaving does not create one shared
  sequence). UI still shows tasks then stacked Stories.
- **Inline descriptions.** Each Story's and Task's optional `description` is a
  block scalar (`|`) written to that issue's `description.md`; omitting it on
  create seeds the default `# <title>`. This is what lets authors write
  Markdown without shell escaping.
- **Author-chosen ids** on every node (see the [id model](#on-disk-layout)):
  required, kebab, unique across the doc, slug-safe, title-independent.
- **Story scope is story + tasks only.** Stacked Stories are `partOf` the work
  root, not the story, so they fall outside a story's subtree. A story-form doc
  may nest only `kind: task` children; `kind: story` there is refused.
- **Fork point preserved.** A story-form doc has no parent nesting, so it
  **preserves the on-disk `stackedOn`** rather than clearing it — a story doc
  never moves the fork point.

### Semantics

- **Upsert.** A node whose id exists (within the declared root's subtree) is
  updated; a new id is created. Ids are matched, not titles, so retitling a node
  in the doc renames its `title` in place rather than creating a duplicate.
- **Prune by default.** Any issue in the declared root's on-disk subtree that
  the doc no longer lists is deleted. `apply` is therefore the full desired state
  of that root's subtree, not a patch.
- **Atomic + validated.** The entire prospective set is run through
  `checkIntegrity` in one pass before any write; a doc that would introduce a
  problem (dangling/wrong-kind referent, cross-root `stackedOn`, cycle,
  duplicate or non-slug id, or an id that already exists outside the declared
  root's subtree) is refused with no on-disk change. Same validator, same
  guarantees as the imperative writer.
- **Idempotent.** Re-applying an unchanged doc rewrites nothing (unchanged nodes
  keep their `updatedAt`), so it is safe to re-`apply` an evolving plan. The one
  exception is **stale-key reconciliation:** if an on-disk `issue.json` carries a
  key the current schema no longer recognizes, a re-apply rewrites that file to
  tidy the stale key and counts it as `updated`. Since this is not a semantic
  change, the node keeps its existing `updatedAt`.

### Declarative/imperative field seam

`apply` owns only **plan shape + prose** and must **never** touch runtime state.
This is enforced in `buildIssue`, which reads the doc for its owned fields and
preserves everything else from the existing same-kind issue. `apply` never
writes a Project or an Effort.

| field | writer |
| --- | --- |
| `title` | `apply` (from the doc) |
| `description` (`description.md`) | `apply` (from the doc) |
| `retro` (Story) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `workQueuedAt`, `workQueuePosition`, `workParkedAt` (work root) | system writer; kind [`get`](#kind-scoped-get--set) only; `apply` preserves |
| `releasedAt` (work root) | system writer (`issue release`); kind [`get`](#kind-scoped-get--set) only; `apply` preserves |
| `source`, `createdByDecomposition` (work root) | system writer ([derive](#derive) writes both; [Decompose and Redecompose](#decompose-and-placement) write `createdByDecomposition`; `issue release` clears `createdByDecomposition`); kind [`get`](#kind-scoped-get--set) only; `apply` preserves |
| `copiedFrom` (Story) | system writer (applying a [shape proposal](#shape-proposals)); kind [`get`](#kind-scoped-get--set) only; `apply` preserves |
| `leftOut` (work root) | system writer (applying a [shape proposal](#shape-proposals) that carries it); kind [`get`](#kind-scoped-get--set) only; `apply` preserves |
| `mergePolicy` (work root) | stamped from the Effort when `apply`, Decompose, or Redecompose creates the root, or copied from the source at [derive](#derive); afterwards imperative only via `setRootMergeSettings` (kind [`set`](#kind-scoped-get--set) field `mergePolicy`, or PATCH); `inherit` / `--clear` / JSON `null` clears the override; `apply` preserves; effective value derived on get |
| `mergeBaseOverride` (work root) | stamped from the Effort's `mergeBase` when `apply`, Decompose, or Redecompose creates the root, or copied from the source at [derive](#derive); afterwards imperative only via `setRootMergeSettings` (kind [`set`](#kind-scoped-get--set) field `mergeBase`, or PATCH); null / `""` / `--clear` clears it; `apply` preserves |
| `labels` (Story assignments) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `kind` | explicit on every `children:` entry (allow-lists above); omitted on root nodes (form key implies kind) |
| `partOf`, `stackedOn` | inferred from nesting (a story-form doc has no nesting, so it preserves the on-disk `stackedOn`); runtime `partOf`/`stackedOn` edits use kind [`set`](#kind-scoped-get--set) |
| `id`, `createdAt` | set on create; `apply` preserves them, never rewrites |
| `status`, `commits`, `noDiff` (Task) | imperative only (kind [`set`](#kind-scoped-get--set) / `issue task add-commit` for `commits`); `apply` preserves |
| `judgment`, `verificationDifficulty`, `model` (Task) | imperative only (kind [`set`](#kind-scoped-get--set)); read via kind [`get`](#kind-scoped-get--set); `apply` and `issue story append` preserve |
| `appended` (Task) | append path only (`issue story append`, `issue story update-from-merge-base`); readable via kind [`get`](#kind-scoped-get--set); not settable; `apply` preserves |
| `branchName`, `worktreePath`, `worktreeBlockedReason`, `worktreeSetupFailed`, `prUrl`, `merged`, `mergedAt`, `review`, `reviewedTasks`, `retro` (Story) | imperative only (kind [`set`](#kind-scoped-get--set)); `mergedAt` is system-written on the `merged` false→true flip (optional caller timestamp); `apply` preserves |
| `coversOutlineVersion` (Story / Task) | effort-form `apply` and `issue story append` stamp it on Stories and Tasks they create, at the Effort's latest outline version; otherwise imperative only (kind [`set`](#kind-scoped-get--set)); both preserve it; neither reads it from YAML |
| `locked` (Story) | imperative only (kind [`set`](#kind-scoped-get--set), Story Overview toggle); `apply` preserves; `apply` and `issue story append` refuse new Tasks under a locked Story |
| `mergeBase` (Story) | derived on get only — never stored; resolver layers the work root's `mergeBaseOverride` / `trunk` / stack topology (see [stacked-PR merge model](#the-stacked-pr-merge-model)) |
| `needsAttention`/`attentionReason` (work root / Story / Task) | imperative write (kind [`set`](#kind-scoped-get--set); `attentionReason` only via `needsAttention` + `--reason`); read via kind [`get`](#kind-scoped-get--set); `apply` preserves |
| `comments.jsonl` | imperative only (`issue story|task comment`); `apply` never reads or writes it |
| `attachments/` | imperative only (HTTP or `issue <kind> attach` / `detach`); `apply` never reads or writes attachment bytes |

So authoring/decomposition is declarative through `apply`, while working the
stack (progress, git facts, escalation, comments, attachments) stays on the
kind-scoped ops — the two never fight over a field.

## Derived state

`derive(issues)` (`app/server/services/derive.ts`) is a pure function (no
filesystem) that, given all issues, computes state that is **never stored** and
so cannot drift:

- **Task `blocked`** — a `todo` Task is `blocked` unless its Story
  (`partOf`) exists with a `branchName` and is not merged, and all earlier
  sibling Tasks (by sequence) are `done`.
- **Story mergeBase** — see [stacked-PR merge model](#the-stacked-pr-merge-model).
- **`mergeSettingsLock`** — on work root derived payloads only. See [stacked-PR merge model](#the-stacked-pr-merge-model).
- **Story status** — `merged` if `merged`; else `pr-open` if it has Tasks,
  all are `done`, and `prUrl` is set; else `in-progress` if `branchName` is set;
  else `not-started`.
- **Story `reviewCurrent`** — `true` when `review` is set, every Task `partOf`
  the Story is `done`, and every such Task id is in `reviewedTasks`; otherwise
  `false` (including when `review` is unset). A covered Task moved back off
  `done`, a Task injected after the review, or any uncovered done Task makes
  the verdict stale until `reviewedTasks` is updated.
- **Story `mergeBaseRef`** — derived on read, never stored, not computed by
  `derive()`. Resolves the git ref a Story worktree branch is cut from,
  compared against, and merged from. Remote name is `origin`. When
  `git remote get-url origin` fails in the Project workspace, the get prints
  the derived `mergeBase` branch name and does not fetch. Otherwise
  `git fetch origin <mergeBase>` runs through the write git path; the local
  branch is left unchanged. When fetch stderr reports `couldn't find remote
  ref`, the get prints the local `mergeBase` name. When fetch fails for any
  other reason, the get exits nonzero with empty stdout (`git-failed`). When
  fetch succeeds, the get prints `origin/<mergeBase>`. The get exits nonzero
  with empty stdout when `branchName` or derived `mergeBase` is missing; it
  does not print a fallback ref. It needs no Story worktree.
  An unreachable `origin` (fetch failure other than missing remote ref) exits
  nonzero the same way.
- **Story `behindMergeBase`** — derived on read from the Story worktree, never
  stored, not computed by `derive()`. `true` when the resolved `mergeBaseRef`
  is not an ancestor of `branchName` (`git merge-base --is-ancestor
  <mergeBaseRef> <branchName>` in that worktree exits 1), including when the
  two histories have diverged. `false` when `branchName` already contains the
  `mergeBaseRef` tip (the ancestor check exits 0). The get exits nonzero with
  empty stdout when `branchName` is missing, derived `mergeBase` is missing,
  the worktree cannot be read, or ref resolution throws; it does not print
  `false`.
  Story review first reads `review`; when it is `awaiting-human`, story
  review stops and leaves it unchanged. Otherwise it reads
  `behindMergeBase` before it judges. A failed get raises
  Story `needsAttention` and stops; it does not judge and it does not finish.
  When `behindMergeBase` is `true` and the Story has a not-done Task titled
  `Update from merge base`, story review stops without judging and without
  appending, and leaves stored `review` unchanged. When `behindMergeBase` is
  `true` and every such Task is `done` (including when none exist), story
  review runs `issue story update-from-merge-base` and stops without judging,
  and leaves stored `review` unchanged. When `behindMergeBase` is `false` and
  `reviewCurrent` is `true`, story review stops without writing `review`.
  When `behindMergeBase` is `false` and `reviewCurrent` is `false`, story
  review judges the diff, decides whether to run the runtime check, and
  records the outcome, all as `agents/issue-tracker-story-review.md`
  defines. It follows the human's standing guidance (defined there too),
  which may require the runtime check despite diff findings, skip it, or
  change how the diff is judged. When it cannot tell what that guidance
  means, it posts a question with `issue story ask-review-question` and
  stops. When
  it runs the check, it spawns `issue-tracker-runtime-validator` with the
  guidance in force. The
  validator derives its checks from the outcomes the Story states, boots
  the Story's stack from the Project `runtime` declaration, and returns
  `clean`, `findings`, or `needs-human`. A diff finding that would undo or
  rework a human-directed change (the human's comments on the Story's
  review, the Tasks linked from those threads, and the `manual` Tasks
  `sync-from-commits` created, as the agent defines) is a reversal and
  appends no Task; every other diff finding is a gap and becomes a remediation Task. When
  story review cannot tell whether a finding is a reversal, it asks with
  `issue story ask-review-question` and stops. A run that both files diff
  gaps and stops below files the gaps first. When the runtime check
  neither fails nor needs a human, story review posts the reversals with
  `issue story report-reversal`, which raises `needsAttention`
  (`Would reverse your change`) and unsets `review` (a `failed` the gaps
  just wrote included), leaving `reviewedTasks` unchanged.
  Runtime findings append no Task: each is an
  observation (what the check exercised, what the Story required, what
  happened) with no prescribed change, and story review posts them with
  `issue story report-runtime-failure`, which raises `needsAttention`
  (`Runtime check failed`) and unsets `review`, leaving `reviewedTasks`
  unchanged. That comment also names each reversal and each human-directed
  change a runtime finding would reverse. Clearing a runtime-failure or
  reversal `needsAttention` with no new comment and no new
  Tasks runs story review again from `review` unset under the guidance
  already in force. A later runtime
  failure posts a new observation the same way. The validator returns
  `needs-human` only when it is stuck on a check
  for a **Request** item in `agents/issue-tracker-runtime-validator.md`
  (supply only — not product behavior on the human's stack). On `needs-human`,
  story review posts the validator's request with `issue story
  request-human` and stops without a verdict, leaving `reviewedTasks`
  unchanged. The coordinator parks a Story at `review` `awaiting-human` and
  continues with Stories not nested under it; once the human's
  `issue story human-done` clears `review`, Close a Story runs story review
  again, whose runtime validator reads the reply to the latest
  `human-request`. The verdict is always story review's.
  Close a Story does not finish on `reviewCurrent` `true` until that behind
  check has run. When the check appends an update Task, stops because one is
  already open, or raises attention, the coordinator re-syncs instead of
  finishing. When the check returns with the branch not behind and
  `reviewCurrent` still `true`, finish runs as specified under
  [Project merge policy](#project-merge-policy).
  A resume of story review counts toward the session cap of three only when
  the previous story-review result set `review` to `failed`. A return that
  appended an update Task, or stopped because one was already open, did not
  set `review` to `failed`, so the later resume after that Task is `done`
  does not count, even when a stored `failed` from before that return is
  still there. The next result that sets `review` to `failed` counts as usual.
- **Story `blocked`** (to start) — a `not-started` Story is `blocked` when it
  has a `stackedOn` parent whose tip cannot be forked yet: the parent must have
  a `branchName` **and** all the parent's Tasks must be `done` (it forks the
  parent's tip, so there is no merge gate). An unstacked Story is never
  blocked by stacking.
- **Work root `rootStatus`** — `done` when it has Stories and all are
  `merged` (derived `merged` is then `true`); `in-progress` if any Story has
  started; else `todo`. A work root is never `blocked`.
- **Story `worktree`** — checkout and branch state for a Story: `path` (stored
  `worktreePath`, omitted when unset), `exists`, `uncommittedCount` (lines from
  `git status --porcelain` in the worktree, without `--ignored`), `dirty`
  (`uncommittedCount > 0`), `dirtyPaths` (one path per counted change,
  submodule paths expanded to their inner paths), `unpushedCommitCount`
  (commits on local `branchName` not reachable from any existing local ref
  among `origin/<branchName>`, `<branchName>@{upstream}`,
  `origin/<mergeBase>`, `origin/<trunk>`, and — when the Story's derived
  `mergeBase` is an unmerged parent Story's branch — that parent's local
  `refs/heads/<mergeBase>` so stacked Stories count only their own commits and
  a child branch with no commits of its own reads `0`, computed in the Project
  workspace over local refs only without `git fetch`; `0` when the Story is
  merged, lacks a local `branchName`, or the repository has no `origin`
  remote), `pushBlockedByStoryId` (when the Story is unmerged, the id of the
  first ancestor Story walking its unmerged `stackedOn` chain from the bottom
  of the stack upward whose `unpushedCommitCount` is above `0`; omitted when
  no unmerged ancestor has unpushed commits or the Story is merged), `upstream`
  (abbrev `branch@{upstream}` when
  configured), `ahead` / `behind` (commits on the branch not on that upstream,
  or trunk when none is configured, and the reverse), `retained` (`exists`
  while the Story is merged or archived), `locked` (`git worktree list
  --porcelain` marks the stored path `locked`), `setupFailed` /
  `setupLogPath` / `setupOutput` (last setup attempt; output is the log text),
  and `blockedReason` (`worktreeBlockedReason`). Merge, archive, and delete
  each attempt safe worktree removal automatically (no `--discard`), refusing
  on uncommitted changes or unpushed commits; an
  unsafe refusal is not an error, and a locked-worktree refusal is absorbed
  the same way. `retained` is how a leftover checkout
  is reported while the Story record still exists.
  Other removal failures still fail the caller. `uncommittedCount` and
  `dirtyPaths` are read through `app/server/services/git-read.ts` with the
  worktree as cwd, using non-blocking git; `upstream`, `ahead`, `behind`,
  `unpushedCommitCount` and `pushBlockedByStoryId` are read from the Project
  workspace's refs (`app/server/services/git-facts.ts`), which the Story
  worktree shares as a linked worktree. `ahead` and `behind` are `0` when the
  Project has no workspace checkout. A
  Story with no `worktreePath`, or whose recorded directory is gone, derives as
  absent (`exists: false`, `uncommittedCount` 0) rather than erroring, while
  still deriving `unpushedCommitCount` and `pushBlockedByStoryId` from the
  Project workspace.
  Served by `GET /api/projects/:projectId/worktrees` as
  `{ worktrees: { [storyId]: state } }` and by `issue story get <storyId>
  worktree`. Concurrent requests for one Project share one in-flight
  computation. The Project read takes `upstream`, `ahead`, `behind`,
  `unpushedCommitCount`, `pushBlockedByStoryId`, `locked`, and per-worktree
  dirty paths from a per-workspace cache (`app/server/services/git-facts.ts`).
  One watcher per Project workspace watches the git common directory: refs,
  packed refs, config, and each worktree's HEAD, index, lock state, and
  gitdir. A ref change marks that workspace's ref snapshot and dirty paths
  stale together; a worktree's index or HEAD change marks that worktree's dirty
  paths stale; worktree registration or lock changes mark the listed worktrees
  stale. The next read takes one ref snapshot (`git for-each-ref`: every ref
  with its SHA and upstream) and recomputes a ref-derived count only when the
  SHAs it was computed from changed. Each worktree's dirty paths are cached for
  at most 5 s so unstaged working-tree edits outside `.git` are still picked up
  shortly; inside the 5 s window, a repeat Project worktree read with unchanged
  refs and index launches no git. A workspace whose watcher fails to start or
  reports an error is logged, and its fields are then read from git on every
  request. `issue story get <storyId> worktree` and the checks that refuse a
  push, a merge or a worktree removal read git directly and never read that
  cache. Not
  attached by `list()` or the pure `derive()` pass.
- **Story / Task / work root `behind`** — an unmerged Story or Task is behind
  when its `coversOutlineVersion` is unset or older than its Effort's latest
  outline version (read from the Effort's `outline/` directory); nothing is
  behind while the Effort has no outline. A Story is unmerged when stored
  `merged` is false. A Task is unmerged unless its Story's stored `merged` is
  true. A work root is behind when any open Story in it (unmerged and not
  archived) is behind. `issue view` prints `behind: true` when it holds; the
  tree chip is `behind`.
- **Story `outlineCheckOpen` and work root `outlineCheckStoryId`** —
  `outlineCheckOpen` is `true` when the Story's `commitSyncCheck` is open
  (`queued`, `checking`, `waiting`, `reconciling`, `failed`), or when a review
  submission on that Story has an active outline check (`status: "tasking"`
  with `outlineCheck.status` in `checking` / `waiting` or `amended: true`, or
  `status: "done"` with `amended: true` while its `reconcilerConversationId`
  run is live); otherwise `false`. A Story with `outlineCheckOpen` true is
  neither runnable nor ready to land, so the work root's `hasRunnableStory`
  excludes it and the work root does not read finished while it holds. The
  work root carries `outlineCheckStoryId` with the id of its first Story in
  sequence order where `outlineCheckOpen` is `true` (omitted when none). Read
  surfaces: `issue story get <id> outlineCheckOpen`,
  `issue root get <id> outlineCheckStoryId`, `outlineCheckOpen: true` in
  `issue story view` when it holds, the `outlineCheck` chip on the Story's
  `issue tree` line, and both keys in the `issue list` derived map.
- **problems** — the integrity checks `derive()` runs over the parsed issues:
  dependency cycles over `stackedOn`; dangling `partOf`/`stackedOn` ids; a
  Story whose `stackedOn` entry is not a Story, or is in a different work
  root; a Task whose `partOf` is not a Story; a Story whose `partOf` is not a
  work root; and a work root whose `partOf` is not a Project. These
  are only the *derive-time* problems; the
  `problems` array returned by `list()` also includes the *read-time* problems
  raised while loading files (malformed or missing `issue.json`, an id that
  disagrees with its directory name, and malformed `comments.jsonl` lines —
  see the [writer contract](#writer-contract) and [glossary](#derived-terms)).

## Effort lifecycle

`deriveEffortLifecycle` (`app/server/services/effort-lifecycle.ts`) derives
an Effort's lifecycle from stored facts and live runs: each stage's state,
reason, actions, and settings, the current work root and the merged roots
before it, at most one wait per stage, every ask, `activity`, and `merged`.
`effortLifecycle` (`effort-lifecycle-facts.ts`) reads those facts.
`GET /api/issues/:effortId` carries the result as `lifecycle`, and
`issue effort get <id> lifecycle` prints the same value. Cockpit effort rows
and `issue effort get <id> activity`, `asks`, and `merged` are that value's
`activity`, `asks`, and `merged`. The model's type is
`EffortLifecycle` in `app/src/features/issues/lib/effort-lifecycle.ts`. The
transition tables below are `EFFORT_TRANSITIONS` and `ROOT_TRANSITIONS` in
`effort-lifecycle-machine.ts`; `effort-lifecycle-machine.test.ts` fails when
a diagram, its table here, and the module disagree. `[auto]` marks a step the
tracker takes without the human. A Page action is the Effort-page button that
takes the step.

### Effort states

```mermaid
stateDiagram-v2
  [*] --> Captured: create
  [*] --> Working: created from a PR link (root, Story, review, no outline)
  Captured --> PlanQueued: autonomous Project with a stakeholder [auto]
  PlanQueued --> Planning: launcher starts the planner [auto]
  Captured --> Planning: Plan…
  Planning --> Captured: planner cancelled before outline v1
  Planning --> Outlined: conclude, decomposition gate on
  Planning --> Decomposing: conclude, decomposition gate off [auto]
  Planning --> OutOfBand: conclude, out of band
  Outlined --> OutOfBand: mark out of band
  OutOfBand --> Outlined: bring back in band
  Outlined --> Decomposing: Decompose… or Redecompose…
  Decomposing --> Outlined: Discard (archives the decomposition's work root)
  Decomposing --> Working: the decomposer's checks pass and the plan is final
  Working --> Working: approved outline amendment, reviewed-Story reconciler, then the coordinator resumes [auto]
  Working --> Behind: a saved outline version is newer than the open root covers
  Behind --> Placing: Update…, Reconcile only…, or Polish only…
  Placing --> Working: polish finishes and the plan is final again [auto]
  Placing --> Behind: chain cancelled or failed
  Working --> Merged: the open root merges
  Merged --> Outlined: a newer outline version is saved (Redecompose offered)
  Working --> Outlined: the open root is archived
  Behind --> Outlined: the open root is archived
```

| From | To | Step | Page action |
|---|---|---|---|
| `[*]` | Captured | create |  |
| `[*]` | Working | created from a PR link (root, Story, review, no outline) |  |
| Captured | PlanQueued | autonomous Project with a stakeholder [auto] |  |
| PlanQueued | Planning | launcher starts the planner [auto] |  |
| Captured | Planning | Plan… | `plan` |
| Planning | Captured | planner cancelled before outline v1 |  |
| Planning | Outlined | conclude, decomposition gate on |  |
| Planning | Decomposing | conclude, decomposition gate off [auto] |  |
| Planning | OutOfBand | conclude, out of band |  |
| Outlined | OutOfBand | mark out of band |  |
| OutOfBand | Outlined | bring back in band |  |
| Outlined | Decomposing | Decompose… or Redecompose… | `decompose`, `redecompose` |
| Decomposing | Outlined | Discard (archives the decomposition's work root) |  |
| Decomposing | Working | the decomposer's checks pass and the plan is final |  |
| Working | Working | approved outline amendment, reviewed-Story reconciler, then the coordinator resumes [auto] |  |
| Working | Behind | a saved outline version is newer than the open root covers |  |
| Behind | Placing | Update…, Reconcile only…, or Polish only… | `update`, `reconcile`, `polish` |
| Placing | Working | polish finishes and the plan is final again [auto] |  |
| Placing | Behind | chain cancelled or failed |  |
| Working | Merged | the open root merges |  |
| Merged | Outlined | a newer outline version is saved (Redecompose offered) |  |
| Working | Outlined | the open root is archived |  |
| Behind | Outlined | the open root is archived |  |

Outlined with no open root offers Decompose… for the first decompose, and
Redecompose… once every root is merged, archived, or superseded and the
latest outline is newer than each covers.

### Work root states

One open root walks this machine. Behind is the root's `behind` flag, not a
state.

```mermaid
stateDiagram-v2
  state "Shape ready" as ShapeReady
  state "Plan not final" as Drafting
  state "Ready for implementation" as Ready
  state "Waiting on kick-off" as Waiting
  [*] --> Shaping: shaping starts
  [*] --> Drafting: `apply` mints the root
  [*] --> Finished: created from a PR link (its Story is ready to land)
  Shaping --> ShapeReady: proposal saved, shape gate on
  ShapeReady --> Shaping: Approve (starts the fill)
  Shaping --> Drafting: shape or fill run ends before plan release
  Drafting --> Shaping: Retry (continues shaping)
  Drafting --> Ready: plan final, execution gate on
  Drafting --> Queued: plan final, execution gate off [auto]
  Ready --> Queued: Queue
  Queued --> Ready: Dequeue (Cockpit)
  Queued --> Implementing: launcher takes a slot [auto]
  Implementing --> Waiting: no runnable Story remains [auto]
  Waiting --> Queued: a stacked Story is started
  Waiting --> Ready: a parent merges and a stacked Story becomes top [auto]
  Implementing --> Paused: Pause (cancels the coordinator's turn)
  Paused --> Implementing: Resume
  Paused --> Parked: Park (Cockpit)
  Parked --> Queued: Resume (front of the queue, with a note)
  Implementing --> Finished: every unmerged Story is ready to land
  Finished --> Implementing: a review submission adds Tasks, the coordinator resumes [auto]
  Finished --> Merged: every Story merged
  Implementing --> Merged: every Story merged
  Merged --> [*]
```

| From | To | Step | Page action |
|---|---|---|---|
| `[*]` | Shaping | shaping starts |  |
| `[*]` | Drafting | `apply` mints the root |  |
| `[*]` | Finished | created from a PR link (its Story is ready to land) |  |
| Shaping | ShapeReady | proposal saved, shape gate on |  |
| ShapeReady | Shaping | Approve (starts the fill) |  |
| Shaping | Drafting | shape or fill run ends before plan release |  |
| Drafting | Shaping | Retry (continues shaping) |  |
| Drafting | Ready | plan final, execution gate on |  |
| Drafting | Queued | plan final, execution gate off [auto] |  |
| Ready | Queued | Queue | `queue` |
| Queued | Ready | Dequeue (Cockpit) |  |
| Queued | Implementing | launcher takes a slot [auto] |  |
| Implementing | Waiting | no runnable Story remains [auto] |  |
| Waiting | Queued | a stacked Story is started |  |
| Waiting | Ready | a parent merges and a stacked Story becomes top [auto] |  |
| Implementing | Paused | Pause (cancels the coordinator's turn) | `pause` |
| Paused | Implementing | Resume | `resume` |
| Paused | Parked | Park (Cockpit) |  |
| Parked | Queued | Resume (front of the queue, with a note) | `resume` |
| Implementing | Finished | every unmerged Story is ready to land |  |
| Finished | Implementing | a review submission adds Tasks, the coordinator resumes [auto] |  |
| Finished | Merged | every Story merged |  |
| Implementing | Merged | every Story merged |  |
| Merged | `[*]` |  |  |

A work root is Merged when derived `merged` holds, Shape ready while a
[proposal](#shape-proposals) waits for Approve, Shaping while a proposal
slot's decomposer is running the shape or the fill, Finished when
`isWorkRootFinished`, Plan not final until `releasedAt`, Parked while
`workParkedAt` is set, and Waiting on kick-off when it has an unarchived
`not-started` Story and derived `hasRunnableStory` is false. A polish,
reconciler, or describer session leaves the work root's state unchanged;
after the shape or fill run finishes, a work root whose plan is not released
is Plan not final. Otherwise, a
root with an unarchived implementing conversation is Paused when that
conversation's last run was cancelled and Implementing otherwise; a root
without one is Queued while `workQueuedAt` is set and Ready for
implementation otherwise.

### Stages, waits, and asks

The stages are `idea`, `outline`, and `workRoot`. When a stage
matches several states, the first of failed, waiting, running, paused, done,
skipped, empty wins. A stage is failed when the owned conversation whose run
started or ended last ended `failed`; its reason is that turn's first line.
For shaping on Work root, a failed shaping or fill run leaves the stage
`failed` with that turn's reason, and a cancelled shaping or fill run leaves
the stage `paused`. Both leave the work root in place, and a derived work
root keeps superseding its source; the stage offers **Retry** (sending that
same decomposer a turn that continues shaping) and **Discard**, and nothing
is undone automatically. With two proposal slots, one slot's failure leaves
the other slot alone. The stage is `failed` only when every slot's
decomposer ended `failed`, with the reason of the one that failed last; it
is `waiting` once the other slot is ready, `running` while the other slot's
decomposer runs, and `paused` when neither is ready or running and one was
cancelled. Each slot whose decomposer ended `failed` or `cancelled` without
a ready proposal has its own action, **Retry primary** or **Retry
secondary**, which continues that decomposer alone; the stage offers it in
every one of those states, and a failed slot's reason is that slot's
`lastTurn` in its [view](#shape-proposals). These actions are quiet, except
that the first is primary when no slot is ready or running.
Outline owns the Effort's planning and mockups conversations and its
describer and outline-check decomposition sessions. Work root owns the
Effort's other decomposition sessions and the current root's implementing
conversations. Idea owns none. The lifecycle counts the unarchived roots
that are not [superseded](#superseded-work-roots). The current root is the
open root (the [active](#derived-terms) one), or the latest merged counted
root when none is open.

`waits` holds at most one wait per stage: an agent waiting on the human
(`answer`) wins over the lifecycle's next step (`step`), which wins over a
`needsAttention` flag (`flag`). An agent waits when its conversation is
unarchived and idle and its last turn ended on the agent's side. While a
placement chain is stored, Work root reads running and its agents have no
wait. A ready [shape proposal](#shape-proposals) on the open root is the
shape gate: Work root's first next step, as soon as one slot is ready. The
wait names the work root with the reason "Approve work root shape" and the
button **Review shape**, which opens the gate on the [Effort
page](#effort-page). It replaces the idle decomposer's wait, and it applies while a
placement chain is stored, so Work root reads waiting. Work root's other
next steps are the decompose, update, and queue steps.

A Story on the current root that waits on the human makes Work root read
waiting without being its wait: its own row on the Story rail carries the
action, and several Stories can wait at once. A Story waits while
`review` is `awaiting-human` (an `attention` ask, "Story review is waiting
on you"), while it is unmerged and its review has a ready standards
assessment (a `review` ask on the review), while it is ready to land and
its effective merge policy is `manual`, and while it is `awaitingStart`.
Neither a Story ready to land nor a Story awaiting start raises an ask.
Work root reads done once every counted root is merged; with its root
Finished and no wait, it reads empty with the reason Awaiting merge.

`asks` holds one ask for every wait that applies, not only the one each
stage shows, ordered `planner`, `gate`, `work`, `review`, `attention`. The
shape gate's ask is a `gate` ask on the work root with the label "Approve
work root shape" and the action **Review shape**, so the Cockpit lists the
Effort under Gates.
`activity` is `needsYou` when there is an ask, else `running` when a stage
reads running, else `idle`. `merged` is true when the Effort has at least
one counted root and every counted root is merged. An archived Effort's
lifecycle carries no actions and no settings.

### Effort page

The Effort page renders `lifecycle` and decides none of it. Under the header
and settings, three stage tabs show each stage's name and state; on a phone
they are one bar whose second line names the first other stage that is
failed, else the first other that is waiting, in tab order, and whose menu
lists every stage with its state. `?stage=` selects a tab. Without it the
page opens on the first failed stage, then the first waiting stage, then the
running stage, then the latest done stage, never a skipped one, and on Idea
when none applies.

A panel opens with one strip: "Stage failed" with the reason and Retry,
"Waiting on you" with the wait's one button, or the running card naming the
role, its activity, and elapsed time. A stage waiting only on Stories has no
strip; their rail rows carry the actions. Retry and Resume send the run's own
conversation a turn that continues it. A skipped stage gives its reason in
the panel.

- **Idea** is the inline idea editor with its file chips until an outline
  exists, then the read-only original.
- **Outline** is the rendered outline with its version, Compare versions,
  Refine, and Launch Storybook. Empty, it shows Plan…; with a work root and
  no outline it offers Write outline from code. **Plan…** opens a dialog of
  Stakeholder, Planner model (only with no stakeholder; sent with the start
  and not stored), "Decompose automatically after the outline" (on stores
  `decompositionGate` false), and "Start implementation automatically after
  decomposing" (Yes, No, wait for me, or Auto: wait only if code approval is
  required, storing `executionGate` false, true, or `auto`). Out of band
  hides both gate fields. Submit saves the fields and starts planning. While
  the stage's `settings` name `plan`, a quiet **Plan settings…** after the
  heading reopens the dialog titled Plan settings; Save stores the fields,
  starts nothing, and the fields the settings list are disabled. **Refine**
  opens the latest planning conversation in Conversations with the composer
  focused.
- **Conversations (n)** sits under Outline when the stage owns a
  conversation. It opens a right-hand slide-over, full screen on a phone,
  on the stage's live session, else its newest open one. Its closed
  switcher lists every conversation the stage owns, archived ones included,
  newest first, labelled by role ("Planner · session n"), and ends with
  **New session from a brief…** once an outline exists. A wait's Open
  button opens it on the waiting session.
- **Work root** shows the stage's reason, its Retry, Resume, and Discard
  actions, and the
  open work root: its title linking to the root page, its id, and a state chip
  (Shaping, Shape ready, Plan not final, Queued, Implementing, Waiting on
  kick-off, Paused, Parked, Finished, or Merged; Ready for implementation is
  said on the wait strip instead), then the
  root's Queue, Pause, Resume, Update…, Reconcile only…, Polish only…, and
  Derive work root… as the lifecycle lists them; the action a wait carries sits on the
  "Waiting on you" strip instead. Once the open root holds a finished
  unmerged Story, the lifecycle root carries those Stories as `reshaped`
  and lists a quiet **Derive work root…** last.
  **Decompose…** and **Redecompose…** open a dialog of "Review the shape
  before Tasks are added" (off), "Second proposal from the secondary
  decomposer" (off), "Start implementation automatically", Target branch,
  and Merge policy (stored as `executionGate`, `mergeBase`, and
  `mergePolicy`); **Update…** offers only the shape-gate checkbox and "Start
  implementation automatically". **Reconcile only…** and **Polish only…** offer only the latter.
  The second-proposal checkbox is disabled while the shape gate is off.
  **Derive work root…** opens a dialog titled Derive work root: "These will
  be reshaped:" over the titles in `reshaped`, the
  banner "The source is behind the outline. The derived work root will be
  too." when the source is behind, the shape-gate checkbox (on), the
  second-proposal checkbox (off), and "Start implementation automatically";
  the derived work root keeps the source's merge base and merge policy.
  Submit saves the changed fields and starts the action with the shaping
  choices it asked for ([Derive](#derive) for derive). While the stage's
  `settings` name `decompose` or `update`, a quiet **Decompose settings…**
  or **Update settings…** after the heading reopens that dialog without the
  checkboxes; Save stores the fields, starts nothing, and the fields the
  settings list are disabled, so a root keeps the target branch and merge
  policy it was minted with. A root whose plan is not final
  reads Plan not final. The Story rail lists the root's Stories in stack
  order, each with its rail dot, title link, id, Story status chip, a
  "Copied from" link on a copied Story, and
  quiet actions: **Start** while `awaitingStart` (or **Queued** while
  `startRequested`), **Open review** when the Story has a review, else **Start
  review** (not offered on a merged Story or one with no Task commits),
  which creates the review and
  opens the workbench; **Push changes** while unpushed commits remain;
  **Open pull request**, **Merge**, or **Enable auto-merge** where the Story
  page would show that button — disabled with the reason while unpushed
  commits remain — opening that page's dialog or confirmation, for a
  Story whose effective merge policy is `manual`; and a
  plain `PR #n` link when the Story has a pull request. A blocked Story has a dashed
  edge, and the Story a wait is about carries the amber dot. A merged root
  shows what landed: its PR or merge commit and
  date. **Earlier merged roots** is collapsed under it and shows the same
  for each merged root in `history`. With every root archived the stage
  reads All work roots archived and offers Show archived, where each
  archived root offers Unarchive, and Refine. Park, Dequeue, and reordering
  stay on the Cockpit. **Conversations (n)** sits under Work root as it does
  under Outline, over the Effort's decomposition-channel sessions and the
  shown root's coordinator sessions.
- **Shape gate.** Closed, the gate is the "Waiting on you" strip with
  **Review shape**. Open, the strip shows "Approve work root shape" in
  place of the button, and the proposal's [stack](#shape-proposals) takes
  the work root's place: a read-only Story rail in stack order, headed
  Proposed Story stack, each Story's title and description, with each rail
  dot on its title's line. A copy is marked "Copied from" with a link to its
  source Story. An Update's added Stories sit in place among the work root's
  own, which show only their linked titles. A left-out statement sits above
  the stack, headed "Left out of this shape". With two proposals, a toggle
  labels each slot with its decomposer and the pin id of the model that
  shaped it (a retired built-in id includes `-> <successor>`) and shows it
  as ready, shaping with elapsed time, or failed; selecting a shaping slot
  shows the decomposer's running line and current activity, and selecting a
  failed slot shows its reason and **Retry**. **Refine** opens the visible
  slot's decomposer in Conversations with the composer focused, **Approve**
  (or **Approve primary** / **Approve secondary** with two proposals) applies
  the visible ready proposal — asking for confirmation naming the other
  decomposer by that same pin id label when it is still running — and
  **Discard** stays visible on
  every side and asks for the Discard confirmation. On a phone the three
  stay pinned while the stack scrolls.

Below the stage panel, on every stage, **Notes** is an inline Markdown
editor over the Effort's `notes.md`, with dictation and a local draft like
the idea editor. It saves through `PATCH /api/issues/:effortId` with
`{ notesText }`; unlike the idea, it is editable before and after outline
version 1. Saving it empty clears the notes. The CLI neither reads nor
writes notes.

The Project Structure tab's **New** menu offers New effort, New story, and
New code review. **New code review** opens a picker that loads a GitHub pull
request (see [On-disk layout](#on-disk-layout) for a pull request no Story
links) or picks one of the Project's Stories, then opens its review
workbench. The workbench's back link returns to the containing Effort's
Work root stage.

### How runs end

A conversation's `lastTurn` caches its last turn boundary: `human` (a
prompt), `agent` (an assistant reply), `failed` (an `error` or
`host_crash_recovery` event, with the event's first line as `reason`), or
`cancelled` (a `run_cancelled` event). A conversation with no cached value
reads the boundary from its transcript tail.

- A cancelled root-session run appends `run_cancelled`; a run that ends in
  an error appends an `error` event. Review runs keep their own endings.
- A delegated mockup author run copies its steps into the author's session,
  then appends `run_cancelled` when it was cancelled and an `error` event
  when it failed.
- Restart recovery closes a dead run's open tool calls, appends the
  host-crash note unless the transcript already ends on one, clears the
  placement chain the run was the current step of, and clears the live
  marker. Nothing restarts the run.
- A placement step that ends any way other than finishing clears the chain.

## Agent model resolution

**Canonical rule.** Subagent model resolution — frontmatter `model:` vs
spawn-time selection, ID forms, and how to verify the effective model — is
defined in the Project **`codingStandards`** supporting doc, section **Subagent
model resolution** under **Skills and Subagents** (see [Project supporting
docs](#project-supporting-docs)). That text is the standing rule; this SPEC does
not restate it. **Read**
`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-consult-supporting-doc.md`
with key `codingStandards`.

**Delegation refusal.** Every `delegate` run resolves its target model (a
Task's resolved model for `issue-tracker-implementor`, an Effort's `plan` cell
for `issue-tracker-planner`, or the role's frontmatter pin otherwise) through
`resolvePin` and sends the pin's full parameter set, following a retired
built-in's successor chain to a live pin. When `resolvePin` refuses the model
(not a pin, or unavailable due to missing base model, unadvertised parameter
value, or missing required parameter), `delegate` starts nothing and returns
`{ ok: false, failureClass: "model-unavailable", isRetryable: false, message }`
with no `agentId`, where `message` names the pin, the reason including any
missing parameter, and that the fix is in settings. Missing Task or Effort
scores stay a thrown caller error. On `model-unavailable`, the delegating agent
raises `needsAttention` on its issue with `message` as the reason and stops.

**`agents/` layout.**

- A file under `agents/` with YAML frontmatter is a **Task-spawnable
  subagent** — the kind coordinators spawn via Task / `subagent_type`.
- A file whose basename starts with `_` and has **no** YAML frontmatter is a
  **shared include**: not spawnable on its own. Delivery follows one rule:
  **inject what every run of a role needs; Read what only some runs reach.**
  `agents/capabilities.json` (see [Capability manifest](#capability-manifest))
  declares each role's injected files and Project supporting doc keys; files
  reached only on some runs stay out of the manifest and are loaded by
  absolute-path **Read** (a markdown link alone is not enough). The inject lint
  (`npm run lint:inject`, `app/scripts/check-inject.ts`) enforces that injected
  files omit Read-from-disk headers and do not tell readers to **Read** a file
  already in the same injected set.

**Cross-cutting `_issue-tracker-*` includes.** Shared contract files under
`agents/` (basename `_issue-tracker-*.md`, no frontmatter) follow the
inject-vs-**Read** rule above. Among them, `_issue-tracker-ikigai.md` carries
the universal framing for pipeline agents: every manifest role receives it via
injection, and standalone skills invoked outside an already-injected role
**Read** it. The coding standard that sanctions this prose lives in a Project
attachment outside version control; this SPEC entry is where the invariant is
durable.

**Per-role craft line.** What the include cannot say is what a particular role
is good at, so each role carries one line naming the craft it is trusted with,
sitting with its role intro. A role whose spawnable files share one body
carries the line once in that body
(`_issue-tracker-implementor.md`, `_issue-tracker-planner.md`) and not in
each spawnable file. Like the include, the line never modulates scope, effort, or
thoroughness.

## Capability manifest

`agents/capabilities.json` declares the capability contract for app-channel
agent sessions. It holds `noRole` (`{ "profile": "<id>" }`, naming the profile
a session with no role resolves — `chat`), named `profiles`, and `roles`. Each
profile specifies `settingSources`, `inject`
(`{ kind: "skill" | "rule", path }`, relative to `agents/`), `customTools`,
`builtins`, and `mcp`. Every session resolves one of the named profiles.

- **Profile descriptions and order.** Every profile carries a one-line
  `description`; manifest load refuses a profile without one (naming the
  offending profile). Profiles are listed narrowest grant first in manifest
  order, and every surface that lists profiles (including the Agents catalog at
  `/agents` and `GET /api/agent-capabilities`) preserves that order.
- **Profile roster.** Six profiles, each named for what it enables. A role's
  `roles` entry names its profile.

  | Profile | Enables | Injects |
  |---|---|---|
  | `read-only` | Reads of files, and of the tracker and git through `issue_read` and `git_read` | ikigai, CLI preamble |
  | `liaison` | Delegation and file reads | ikigai |
  | `shell` | Shell and file reads | ikigai, CLI preamble |
  | `coordinator` | Shell, file reads, and delegation | ikigai, CLI preamble, delegation |
  | `workspace` | Shell, editing, verification stack, browser | ikigai, CLI preamble, verification store |
  | `chat` | What a general agent needs: shell, reads, editing, web, delegation, verification stack, browser | Umbrella skill, global coding standards, CLI preamble, ikigai, chat-only rule |

- **Every role definition has an entry.** Manifest load refuses a role
  definition (`agents/<role>.md`) with no entry in `roles`, naming the file, and
  an entry that matches no role definition. Resolving a role id with no entry
  throws.
- **No-role entry and `chat` profile.** `noRole` names the profile (`chat`)
  that sessions with no role resolve: only Project chat and manual
  issue-channel sessions. Manifest load refuses a `noRole` entry that names an
  unknown profile. `chat` grants every tool a general agent needs (including
  `file_cursor_sdk_bug`, and none of `issue_read`, `git_read`, or
  `review_finding`) and carries no task role body, include, or skill. Its
  chat-only rule is the prose-diff rule
  (`agents/_issue-tracker-chat-prose-diffs.md`). `issue-tracker-general` runs
  on `chat`.
- **Launch kinds.** Each entry in `roles` may carry `launch`, a non-empty list
  drawn from `"delegable"` and `"session"`, which defaults to `["delegable"]`
  when omitted. Manifest load refuses empty lists, unknown kinds, and duplicate
  entries. `delegate` spawns and `listSpawnableRoleIds` lists only roles whose
  `launch` includes `"delegable"`; attempting to `delegate` a session-only role
  throws `role "<id>" is launched by the server only`. `issue-tracker-planner`
  carries `launch: ["delegable", "session"]`. Server-launched session roles
  (`issue-tracker-auto-plan-stakeholder`, `issue-tracker-decomposer`,
  `issue-tracker-describer`, `issue-tracker-implementing-coordinator`,
  `issue-tracker-outline-check`, `issue-tracker-polish`,
  `issue-tracker-reconciler`) carry `launch: ["session"]` and omit a frontmatter
  `model:` pin because their launch selects the model; `validateRoleBodies()`
  requires a live built-in `model:` pin for delegable roles and validates any
  `model:` pin that is present. The Agents catalog reads `launch` from here.
- **Role extensions.** Each entry in `roles` names a `profile` and may carry
  `extend` with any subset of `inject`, `customTools`, `builtins`, `mcp`, and
  `supportingDocs` (a list of keys from `vision`, `codingStandards`,
  `designSystem`, `gateRubric`, `verification`). `supportingDocs` is valid only
  on an extension. An extension only adds. Manifest load refuses
  `supportingDocs` on a profile, unknown `supportingDocs` keys,
  any extension entry already granted by the role's profile (naming the role,
  field, entry, and profile), and duplicate entries within an extension.
- **Resolved set.** A role's resolved set (`resolveRoleSet`) is its profile's
  entries followed by its extension's entries, field by field, plus its
  extension's `supportingDocs` keys in declared order. Roleless spawns resolve
  the `noRole` profile (`chat`) with no `supportingDocs`. The Agents catalog
  shows each role's resolved set, including extension entries; its shared
  default entry shows the `noRole` profile.
- **Injection.** On a fresh session (both app conversations and nested
  `delegate` spawns), the server prefixes the first prompt with, in order: the
  profile's injected files, the extension's injected files, the Project docs for
  the declared `supportingDocs` keys, the role definition (`agents/<role>.md`
  with frontmatter stripped), then the prompt. Project docs come from the
  conversation's Project (a nested `delegate` runs inside its parent's
  conversation and uses that Project, so a spawn with no issue still receives
  them). Each key resolves via the Project's `supportingDocs` entry
  (`attachment:` or `workspace:`, the same resolution the summary `Mission:`
  line uses):
  - Present and readable: heading `Project supporting doc: <key>` followed by
    the file's text.
  - Not set on the Project:
    `Project supporting doc: <key> is not set for this Project.`
  - Set, but the file cannot be read:
    `Project supporting doc: <key> could not be read.`
  Absent keys yield their single line and the spawn proceeds. A resume injects
  nothing while still rebinding `settingSources`, `customTools`, `builtins`, and
  `mcp`.

## Design rationale

**Directory-per-issue is the source of truth (no database).** Issues are plain
files an agent, a human, or git can read and diff. There is no schema migration,
no server required to inspect state, and the on-disk tree *is* the data model.
`description.md`, `comments.jsonl`, and `attachments/` are discovered by convention
from the id (no path fields in `issue.json`), so metadata cannot point at a
missing file. Markdown links into `attachments/` are a separate convention and
may dangle — see [Attachments](#attachments).

<a id="parent-prose-must-not-restate-descendant-lists"></a>

**The plan lives distributed across tiers.** The Effort's outline holds the
feature description (`# Background`, then `# Implementation` by feature
area); the work tree
replaces a giant plan/spec only when the plan's shape, seams, dependencies, and
contracts are captured in it per
`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-plan-body.md`:
shared contracts as concrete shape (names, fields, behavior) in the Story that
introduces them, standalone unit prose in each Story, and each Task's outcome,
seams, and contracts (that include's compression target).
Companion material belongs **with
the issue that uses it** — inlined in `description.md` or attached beside it
(link rules in [Attachments](#attachments)). Verbatim copy of the outline into
one Story with empty children is not sufficient — distribution and a completeness pass are
what make the tracker a standalone basis for a future implementor. A parent's
`description.md` MUST NOT enumerate or restate the specific work its children
individually cover. Parent prose carries scope, approach, and context; the
*enumeration of units* is the child list itself
(work root → its Stories; Story → its Tasks) — not a mirrored per-child checklist in the parent. Children
get pruned or reshaped during plan cleanup, so a parent that mirrors them
drifts into orphan claims.

**A validated service layer is the only writer.** The CLI (for agents) and the
HTTP routes (for the UI) are thin adapters over `services/issues.ts` (and
`services/attachments.ts` for attachment bytes). Every write goes through the
same validation, partial-merge, and serialization, so an issue cannot be left
in a broken state regardless of who wrote it. Integrity is enforced at the
source rather than trusted at each call site.

**Derived, not stored.** Anything that can be computed from the whole set —
Story and work root status, `blocked`, `mergeBase` — is computed by the pure `derive()`
and never written to disk. Stored duplicates of derived facts are the classic
source of drift; by refusing to store them, the tracker cannot show a status
that disagrees with reality. A Task's `status` (the one genuine human/agent
decision) and sibling `order` (authored implicitly via doc position or
imperative append) are stored.

**Read-only git from the server; agents write.** The server never mutates a
repository — no refs, objects, index, or working tree — and never runs git
commands outside the read-only allow-list enforced in
`app/server/services/git-read.ts` (`show`, `diff`, `cat-file`, `rev-list`,
`rev-parse`, `merge-base`), always with `cwd` set to the Project `workspace`
via `requireProjectWorkspace`. It reads external delivery state by shelling out
to `gh` with ambient auth and owns no credentials. Stored pull-request
facts are `prUrl`, `merged`, and `mergedAt`. Checks, mergeability, and review
state are cached from the last sync pass; ordinary page loads read that cache.
Agents run git themselves for writes and record durable git facts
— `branchName`, `prUrl`, `commits`, `merged` — through the CLI. The tracker's
job is to model the stacked-PR *plan* and its progress, not to drive git writes.
This keeps it safe to run anywhere and impossible for the server to corrupt a
repo.

**Correct-by-construction over defensive layering.** Malformed files and
integrity violations become `problems` that are surfaced in the UI and CLI, not
errors that are swallowed or states that are silently repaired. A write that
would introduce a problem is refused up front.
