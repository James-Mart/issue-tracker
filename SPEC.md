# issue-tracker: glossary + design rationale

This is the canonical glossary for the issue-tracker plugin, referenced by both
skills. It defines every term the code, docs, and UI use, and explains the
design decisions that make the model correct-by-construction. Read it before
authoring issues or changing tracker code.

The tracker models work as a tree of **Project > Epic > Story > Task** nodes
that maps onto git stacked PRs, plus **Idea** nodes and optional **project-level
Stories** that sit beside Epics under a Project (Ideas are capture items, not
work; a project-level Story is work without an Epic wrapper). An **Outline** is
a versioned feature description under a Project, not a work item. A directory per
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

- **Project** — the top-level container that groups related Epics, Ideas, and
  project-level Stories. Purely organizational: it carries **no status**
  (derived or stored) and none of the assignee/needs-attention fields — a
  `title`, a `description.md` overview, an optional `workspace` (the absolute
  path to the local git checkout this Project covers; repo-touching agents run
  there — see [workspace](#project-workspace)), a `trunk` git ref (default for
  derived `mergeBase` when no `mergeBaseOverride` applies; defaults `main` —
  see [Project trunk](#project-trunk)), and an optional closed `labels` catalog
  (see [Project labels](#project-labels)). Has no `partOf`.
- **Epic** — a body of work (replaces a giant plan/spec). Contains Stories; its
  `description.md` follows work root shape and Epic contracts in
  `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-plan-body.md`.
  Carries `blockedBy` (a list of other Epic ids
  in the same Project that must finish first), an optional `mergeBaseOverride`
  (redirects first-layer Stories' derived `mergeBase` away from `trunk` — see
  [stacked-PR merge model](#the-stacked-pr-merge-model)), an optional
  informational `retro` record (`in-progress` while mining, `done` once retro
  posts its terminal comment; no workflow branches on it), and optional
  `labels` assignments from the
  Project catalog (see [Project labels](#project-labels)). Has **no stored
  status** — its status is fully derived from descendants. Is `partOf` a
  Project (required). Prefer an Epic when the plan needs sibling root Stories,
  stacking, or Epic `blockedBy`.
- **Idea** — a Project-level capture item (title, description, attachments,
  archive, optional `stakeholder` model slug, and optional `labels` assignments
  from the Project catalog — see [Project labels](#project-labels)) that agents
  and humans mine later into real work. An Idea is the seed for
  `issue-tracker-plan` and `issue-tracker-auto-plan`. A planner session on
  an outline also runs `issue-tracker-plan` to amend that outline in place
  or to grill a new planning session from a brief.
  Re-shaping an existing tree uses `issue-tracker-plan-polish`; authoring a
  tree directly uses `issue-tracker-authoring`. Leaf kind: no children, no
  assignee/needs-attention, no stored status or git fields (planning phase is
  derived as **`ideaStatus`** — see [Derived state](#derived-state)). `stakeholder` picks who
  holds the stakeholder seat (see [Roles](#roles)): a model slug means an
  agent holds it; unset means the product owner takes the seat personally
  and drives the grill. Supports comments and
  kind-scoped CLI `comment` (same path as other kinds). Is `partOf` a Project
  (required). Epics, Ideas, and
  *root* project-level Stories share one Project-child sibling `order` space.
  There is no separate Idea Board kind — the "board" is the Project's board
  children in the tree/CLI/UI.
- **Story** — a unit of work that contains Tasks. Is `partOf` an **Epic**, a
  **work root**, or a **Project** (required). A Story under a Project (no Epic) is a
  *project-level Story* — use it when the plan is a single Story plus its
  Tasks. Prefer wrapping in an Epic when you need sibling root Stories,
  stacking, or Epic `blockedBy`. Carries `branchName`, `stackedOn`,
  `prUrl`, `merged`, `review`, `reviewedTasks` (Task ids the review covered),
  an optional informational `retro` record
  (`in-progress` while mining, `done` once retro posts its terminal comment;
  same enum as Epic; no workflow branches on it), and optional `labels`
  assignments from
  the containing Project catalog (see [Project labels](#project-labels)).
  Status and derived `mergeBase` are never stored. A project-level root Story
  may also store `mergeBaseOverride` (set via imperative `mergeBase` — see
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
  `assignee` (Task-only ownership; in the work loop, overloaded as the
  implementor model family key — `composer`, `grok`, or `opus`), `commits` (ordered oldest-first full shas;
  empty until a commit is recorded, and empty for a `noDiff` Task), and an optional `noDiff` flag (set via kind
  [`set`](#kind-scoped-get--set) when the implementor deliberately lands no
  source-controlled file changes).
- **Outline** — a versioned feature description. Is `partOf` a Project
  (required). The body is the outline. Each saved body whose text differs from
  the current `description.md` creates the next integer version, starting at
  1, and keeps every prior body. The latest body is `description.md`; snapshot
  `n` is `versions/<n>.md`. Stored `bodyVersion` is that latest integer.
  `issue outline get <id> version` prints it. `archived` defaults `false`.
  No children, assignee, needs-attention, or comments. Attachments are
  limited to the [outline mockup](#outline-mockups) names. Sibling `order` is its
  own per-Project group, separate from the board, and `issue tree` does not
  render outlines.
- **Work root** (kind `root`) — the lean Effort child that holds Stories, so a
  Story stack has a single work root. Its id is its title, and it has no
  description, comments, or attachments. In the graph it is `partOf` its
  Effort's Project and carries `effort`, its Effort's id. It stores an
  optional `mergeBase` (`mergeBaseOverride` in the graph) and `mergePolicy`,
  both stamped from the Effort when the root is minted (effort-form `apply`,
  or `createWorkRoot(effortId, { id })`, which returns `{ id, mergeBase, mergePolicy }`),
  plus `releasedAt`, the work-queue fields, `needsAttention`, `archived`, and
  its sibling `order` (its own per-Project group). It holds the implementing
  queue slot as an Epic does. Derived `merged` is true once it holds a Story
  and every Story it holds is merged; derived `epicStatus` reads as an Epic's
  does. Kind-scoped `add` does not create one; a decomposer mints it by
  applying a tree into the Effort. `title` and `partOf` are fixed.

### Relationships

Six relationships, each with a distinct, non-overlapping role:

- **partOf** — *containment*: the node this one belongs to. A Task is `partOf`
  a Story; a Story is `partOf` an Epic, a work root, **or** a Project; an Epic,
  Idea, Outline, or work root is `partOf` a Project. It points exactly one tier up and builds the tree.
  Projects have none.
- **stackedOn** — *the single git fork point* of a Story: which one Story it
  forks from. Story-only, always singular, and strictly within one container
  (same Epic, same work root, or same Project for project-level Stories). Absent means
  unstacked — derived `mergeBase` follows
  [stacked-PR merge model](#the-stacked-pr-merge-model) (override or Project
  **trunk**). It is the **sole** inter-Story edge, so within a container the
  Stories form a forest of independent stacks — a tree, never a DAG, with no
  internal merge gate. Authoring preference: stacks belong under an Epic; a
  lone project-level Story is the usual Project-child form.
- **blockedBy** — *cross-Epic ordering*: a list of other Epic ids **in the same
  Project** that must finish (all their Stories merged) before this Epic can
  start. Epic-only, and the only edge that crosses an Epic boundary. This is what
  makes the Epic-level dependency graph a DAG.
- **sourceIdea** — *provenance*: the only edge from work back to a capture item.
  An optional reference to one Idea **in the same Project**, carried by Epics,
  root project-level Stories (the plan root the Idea produced), Tasks
  (the append path — each appended Task records its source Idea), and Outlines
  (the feature description planning produced from that Idea). Not on
  Epic-child or stacked Stories. Ideas never carry `sourceIdea`, so the edge
  cannot form a cycle; provenance for nested Stories and Tasks
  comes from the containment chain.
- **sourceOutline** — *outline version*: optional `{ outline, version }` on
  Epics, Stories, and Tasks. `outline` names one outline in the same Project;
  `version` is one of that outline's saved versions (a positive integer no
  greater than its latest `bodyVersion`). It records the version the item was
  authored or last reconciled against. Imperative only (kind [`set`](#kind-scoped-get--set));
  `apply` and `issue story append` preserve it and never read it from YAML.
  Cleared when that outline is deleted. Derived **`behind`** is separate
  (see [Derived state](#derived-state)).
- **coversOutlineVersion** — *Effort outline version*: an optional positive
  integer on Stories and Tasks in an Effort, standing in for `sourceOutline`
  there: the Effort outline version the item was authored or last reconciled
  against. A work root stores none. Effort-form `apply` and
  `issue story append` stamp each Story and Task they create at the Effort's
  latest outline version (left unset while the Effort has no outline) and
  preserve it on existing items; the reconciler restamps with kind
  [`set`](#kind-scoped-get--set).
#### Fan-in (why a multi-parent dependency becomes a stack)

The one thing a single `stackedOn` fork point cannot express is a unit that needs
code from **two** parallel Stories at once (the classic diamond: Stories A and
B both fork the Project trunk, worked in parallel, and C needs both). Rather than
reintroduce a Story-level multi-parent edge — which would force a merge gate
*inside* an Epic and break the "one Epic run = one clean, bottom-up-mergeable
stack of PRs" property — authoring linearizes it: B stacks on A, and C stacks
on B. The tradeoff is deliberate: A and B give up their parallelism, while the
plan stays one work root and C never waits on a separate Epic to merge.

#### The stacked-PR merge model

Every Story has a derived **`mergeBase`**: the git ref that `start-branch`
checks out from and that `finish-branch` targets for PR/merge. It is
resolved on read — never stored on disk, never written by cascades. Call
sites use `issue story get <storyId> mergeBase`.

An optional stored **`mergeBaseOverride`** on a **project-level root Story**
(`partOf` the Project, no `stackedOn`) or an **Epic** redirects unstacked
resolution away from `project.trunk`. The CLI setter is named `mergeBase`
and writes that stored key (same alias pattern as other imperative sets):

```
issue story set <rootStoryId> mergeBase <branch>
issue epic set <epicId> mergeBase <branch>
```

`issue story get <storyId> mergeBase` stays the **derived** value (override
already layered in). First-layer Epic Stories inherit the Epic's base and
cannot carry their own override (keeps one base per Epic). `apply` never
reads or writes `mergeBaseOverride`.

**One operation.** Every PATCH or CLI write of a root merge-base override or
merge-policy override calls
`setRootMergeSettings(id, { mergeBase?: string | null, mergePolicy?: MergePolicy | "inherit" }, { mode: "human" | "system-revert" })`
(`app/server/services/root-merge-settings.ts`). Null or `""` `mergeBase`
clears `mergeBaseOverride` so the root inherits Project trunk. `"inherit"`
clears the stored merge-policy override. PATCH
`/api/issues/:id` and `issue epic|story set <id> mergeBase|mergePolicy` call
it in `human` mode (`mergePolicy inherit`, or `--clear` on either field,
clears that override). `system-revert` bypasses the lock and nothing else.

**Eligibility.** Only an Epic or a project-level root Story (`partOf` the
Project, no `stackedOn`). A stacked Story or a first-layer Epic Story is
refused on every caller: `mergeBase can only be set on a root-level Story or
an Epic` when the write includes merge base, and `mergePolicy can only be set
on a root-level Story or an Epic` when it includes only merge policy.

**Lock.** In `human` mode the write is refused while the root Story has an
open pull request or is merged; for an Epic, while any child Story (`partOf`
the Epic, stacked Stories included) has an open pull request or is merged.
A pull request GitHub has closed is not open: reconcile's closed-pull-request
attention (`Closed pull request <url>`) is that signal, so the lock lifts
when that attention is current. The error code is `merge-settings-locked`
and its message is the same `reason` the derived payload exposes. A root
Story's lock considers that Story only, not its stacked children.

**`mergeSettingsLock`.** `derive()` sets this on Epic and project-level root
Story payloads only:
`{ locked: false }` or `{ locked: true, reason: string }`. The reason names
the way out. A Story with an open pull request uses `Locked while this Story
has an open pull request. Close it to change the base.` A merged Story or
Epic child names the actual base branch it merged into (`Locked while …
already merged into <branch>`). When that base cannot be resolved the reason
is `already merged` — never the word `trunk`. `issue epic|story get <id>
mergeSettingsLock` prints the object as JSON; other kinds omit the field.

**Auto-revert.** Each PR sync pass checks every Epic and every project-level
root Story whose stored `mergeBaseOverride` names a different branch from the
Project trunk. Remote-tracking prefixes (`origin/` and `refs/remotes/origin/`)
are stripped before that comparison and before the GitHub query, the same way
reconcile reads `baseRefName`. The pass asks GitHub for a merged pull request
with that override branch as head and the Project trunk as base. When one
exists, the pass calls `setRootMergeSettings` in `system-revert` mode with
`mergeBase: null`. The lock does not apply, so the clear lands while a pull
request is open. The stored merge-policy override is not changed. The root
Story's derived `mergeBase`, and the derived `mergeBase` of each of that
Epic's first-layer Stories, then resolve to the Project trunk. If the GitHub
read fails, every override stays and the pass reports the failure the same
way it reports any other sync failure.

**Auto-delete.** This revert assumes the repository deletes a branch when its
pull request merges. GitHub then retargets dependent pull requests onto the
trunk, so reconcile's head-plus-base match (`branchName` against the derived
`mergeBase`) still finds those pull requests after the override is cleared.
The tracker does not edit pull requests on GitHub and does not set a rebase
flag on revert. A Story that is behind the new trunk is caught up by the
Update from merge base Task at Story review.

- **Resolver** — canonical algorithm (same as `derive()` /
  `issue story get … mergeBase` / `app/server/resolve-merge-base.ts`):
  - no `stackedOn`, `partOf` a Project (root Story) → that Story's
    `mergeBaseOverride` if set, else the Project's `trunk` (defaults `main`)
  - no `stackedOn`, `partOf` an Epic (first-layer Story) → the Epic's
    `mergeBaseOverride` if set, else the Project's `trunk` (any override on
    the Story itself is ignored)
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

Under `pull-request` / `manual` [merge policies](#project-merge-policy), each
finished Story is planned as a PR against its derived `mergeBase` (after
parent merge, usually the Project trunk or an explicit override). The local
`merge` and `fast-forward` policies integrate each finished Story directly into
that same derived `mergeBase` with no PR, so a stack still lands bottom-up but
never touches a remote PR.

### Derived terms

These are computed by `derive()` and never written to disk (see
[Derived state](#derived-state)):

- **Stack** — the emergent set of dependent, not-yet-merged Stories under one
  container (an Epic, or a Project for project-level Stories), induced solely by
  `stackedOn`: a forest of independent stacks (each a tree), never a
  cross-Story DAG.
- **blocked** — whether an issue is waiting on a dependency (per-kind rules in
  [Derived state](#derived-state)).
- **Story status** — `not-started` / `in-progress` / `pr-open` / `merged`.
- **Epic status** — `todo` / `in-progress` / `done` (rollup of its Stories).
- **Idea status** — `captured` / `planning` / `outlined` / `planned` /
  `awaiting-direction` (planning phase from sessions, live runs, and stored
  `sourceIdea` / outline edges); also
  `issue idea get … ideaStatus`. Tree chip `status=<value>`.
- **planRoots** — derived reverse of `sourceIdea`: the ids of Epics, root
  project-level Stories, and Stories holding Tasks whose stored `sourceIdea`
  points at this Idea, in ascending `order` (deduplicated by Story id); also
  `issue idea get … planRoots` (JSON array; `[]` when none).
- **generatedOutlines** — derived reverse of outline `sourceIdea`: the ids of
  Outlines in the same Project whose stored `sourceIdea` points at this Idea,
  sorted by ascending `order` then id; archived Outlines stay listed; a pending
  outline draft alone does not count; also `issue idea get … generatedOutlines`
  (JSON array; `[]` when none).
- **planNotFinal** — derived on Epics and root project-level Stories: `true`
  when the issue stores `sourceIdea`, the referenced Idea is present in the
  issue set, and the root has no `releasedAt`; otherwise `false`; also
  `issue epic get … planNotFinal` / `issue story get … planNotFinal`. Tree
  chip `plan not final` when true. A work root reports ready on every surface
  a worker reads only when `planNotFinal` is `false`; [release](#plan-release)
  is the act that declares planning finished.
- **behind** — derived on Epics, Stories, and Tasks. `true` when
  `sourceOutline` names a version older than that outline's latest and the
  item is unmerged; otherwise `false` (including when `sourceOutline` is
  absent). A Story is unmerged when stored `merged` is false. A Task is
  unmerged unless its Story is merged. An Epic is unmerged when its derived
  status is not `done`. Also `issue epic|story|task get … behind`. Tree chip
  `behind` when true. `issue view` prints `behind: true` when the flag holds.
  In an Effort, an unmerged Story or Task is behind when its
  `coversOutlineVersion` is unset or older than the Effort's latest outline
  version; nothing is behind while the Effort has no outline. A work root is
  behind when any open Story in it (unmerged and not archived) is behind;
  `issue root get <id> behind`.
- **Reconciliation needed** — derived on Outlines. `true` when any open
  linked root is behind the outline's latest version; otherwise `false`.
  An open linked root is the set `issue outline open-roots` lists. Behind
  stays derived from that root's `sourceOutline` (see **behind**). Also
  `issue outline get <id> reconciliationNeeded`, which prints `true` or
  `false`.
- **Placement live** — derived on Outlines. `true` while the outline stores
  `placementChain`, or while a decomposer run on the outline is live;
  otherwise `false`. `issue outline get <id> placementLive` prints `true`
  or `false`.
- **mergeBase** — tree chip `mergeBase=<ref>` / `mergeBase=(unset)`;
  also `issue story get … mergeBase`. Resolution:
  [stacked-PR merge model](#the-stacked-pr-merge-model). No second name
  (`base`).
- **needs-attention** — an escalation flag (`needsAttention` + `attentionReason`),
  orthogonal to status; Epic / Story / Task can carry it (Project and Idea
  cannot).
- **assignee** — Task-only. Who currently owns the Task (e.g. `human` or an
  agent id); in the work loop, overloaded as the implementor model family key
  (`composer`, `grok`, or `opus`).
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
  patch surface as Epic `blockedBy`). Never rendered as a tree chip — storage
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
- **archived** — stored visibility flag on Epic / Idea / Story / Task / Outline (never
  Project). Explicit; **not** auto-derived from Done. Cascade and CLI/UI
  filtering — see [Archived visibility](#archived-visibility).
- **problems** — integrity issues that are surfaced, never silently ignored:
  dependency cycles, dangling `partOf`/`stackedOn`/`blockedBy` ids, kind
  violations, and malformed/invalid files.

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

Six kind-uniform single-issue ops take a bare id and dispatch on the issue's
stored `kind`: `view`, `get`, `comment`, `attach`, `attachments`, `detach`,
`merge`. `set`, `add`, and `delete` stay kind-scoped — their flag surface
genuinely differs by kind. Multi-kind / board ops stay global.

The kind-scoped spellings `issue <kind> view|get|comment|attach|attachments|detach|merge`
remain available as asserting aliases: the CLI kind must equal the issue's
stored `kind` (hard error otherwise).

### Bare-id ops (kind-uniform)

```
issue view|get|comment|attach|attachments|detach|merge <id> …
```

| verb | notes |
| --- | --- |
| `view` / `get` / `attach` / `attachments` / `detach` | every kind |
| `comment` | epic / idea / story / task / review (not project) |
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
  optional `--resolve`; optional `--include on|off`; optional `--kind question`;
  optional `--edit <commentId>`).
  Appends one message to `comments.jsonl` (the CLI verb is `comment`; the
  on-disk log is `comments.jsonl`); prints the server-stamped `id` on stdout;
  refuses a Project id. A line anchor is `--path`, `--side`, `--line`, and
  `--commit` together, with optional `--start-line`. A file anchor is
  `--path` and `--commit` with `--side`, `--line`, and `--start-line` all
  absent. Either shape accepts `--kind question` on a new review thread root.
  `--reply-to` is mutually exclusive with
  anchor flags. `--resolve` replies and resolves that review thread in the
  same write; it requires `--reply-to` and `--body`, and there is no CLI
  unresolve. `--include on|off` records `included` or `excluded` on that
  thread without posting a body and prints nothing; it requires `--reply-to`
  and is mutually exclusive with `--body`, `--resolve`, `--link-task`, and
  anchor flags. `--kind question` starts a question thread on a new review thread
  root (a root with no `kind` is a review thread) and applies only to that
  new root, not a reply. `--edit` appends a `comment-edit` for that comment
  and is exclusive with anchor flags, `--reply-to`, `--kind`, `--resolve`,
  `--link-task`, and `--include`. See [`comments.jsonl` message shape](#commentsjsonl-message-shape)
  and [Service layer](#service-layer).
- **`merge`** — `issue merge <storyId> [--auto] [--match-head-commit <sha>]`;
  shells out to `gh pr merge --merge` with owner/repo/number from the Story's
  stored `prUrl` and cwd = the Project `workspace`; refuses other kinds and
  Stories with no `prUrl`; `--auto` maps to `gh pr merge --auto`;
  `--match-head-commit` maps to the flag of the same name; surfaces `gh`
  stderr on failure. After the PR lands, the tracker sets `merged` via the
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
issue <kind> add|get|set|view|delete|comment|attach|attachments|detach|merge
```

`<kind>` is one of `project` | `epic` | `idea` | `story` | `task` | `review` | `outline`.

| verb | kinds |
| --- | --- |
| `add` / `set` / `delete` | every kind |
| `get` / `view` / `attach` / `attachments` / `detach` | every kind (asserting aliases) |
| `comment` | epic / idea / story / task (not project; asserting alias) |
| `merge` | story (asserting alias) |

- **`add`** — `issue project add <title>` (no `--part-of`); children take
  `--part-of`, except outline (below). Description: `--description` and/or
  `--file` (use `-` for stdin). Also: `--assignee` on task; `--stacked-on`
  on story. Prints the new id on stdout.
- **`view`** — asserting alias for `issue view <id>`.
- **`delete`** — `issue <kind> delete <id>`; cascades per
  [Deletion policy](#deletion-policy).
- **`comment`** — asserting alias for `issue comment <id> …`.
- **`merge`** — asserting alias for `issue merge <storyId> …`.
- **`attach` / `attachments` / `detach`** — asserting aliases; see
  [Attachments](#attachments).
- **`append`** (story only) — `issue story append <storyId> <file>`; upserts
  Tasks from a story-form apply doc onto an existing Story without pruning
  omitted Tasks. The Story may belong to an Effort; new Tasks are stored with
  it and stamped with `coversOutlineVersion` at the Effort's latest outline
  version. New Tasks land at the tail with `appended: true`; restated
  Tasks upsert in place. Refuses merged Stories, new Tasks on a `locked`
  Story, stacked-Story children, and docs whose `story.id` does not match
  `<storyId>`. Prints created/updated
  ids and echoes the resulting subtree.
- **`update-from-merge-base`** (story only) —
  `issue story update-from-merge-base <storyId>`; appends one predefined
  maintenance Task (no Idea, no planning round) that merges the ref
  `mergeBaseRef` prints at execution time into the Story branch. Refuses when
  the Story lacks `branchName` or a derived `mergeBase`, when the Story is
  merged, or when a not-done Task titled `Update from merge base` is already
  on the Story. Prints created/updated ids.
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
- **`human-done`** (story only) —
  `issue story human-done <storyId> [--note <text>]` posts a comment (`role`
  `human`, `type` `human-response`) with `replyTo` set to the latest
  `human-request` thread root, and clears `review`. The note is the comment
  body; omitted or blank stores an empty body. Refuses when `review` is not
  `awaiting-human`. Prints the new comment id.
  `POST /api/stories/:id/human-done` with body `{ note?: string }` calls the
  same store operation and returns the comment.
- **`add`** (outline) — `issue outline add --in <projectId> --title <title>
  --description-file <path|-> [--source-idea <ideaId>]`. Creates an outline
  `partOf` that Project. The file is body version 1 (`-` reads stdin). With
  `--source-idea`, the outline stores that `sourceIdea`, and every live replay
  bundle on the Idea moves onto the outline (see
  [Outline mockups](#outline-mockups)). Prints the new id. Refuses a parent
  that is not a Project.
- **`view`** (outline) — `issue outline view <id> [--version <n>]`. Prints
  metadata, including `version: <n>`, and a body. Without `--version`, `<n>`
  is the latest and the body is `description.md`. With `--version`, the body
  is snapshot `<n>`. `<n>` is a positive integer. A version newer than
  `bodyVersion`, or a missing snapshot, is an error. Bare `issue view <id>`
  shows the latest body and has no `--version`.
- **`versions`** (outline) — `issue outline versions <id>`. Prints each saved
  version number, oldest first, one per line.
- **`diff`** (outline) — `issue outline diff <id> <from> <to>`. Unified diff
  of body `<from>` against body `<to>` (`--- version/<from>`,
  `+++ version/<to>`). Identical bodies print nothing and exit 0. A version
  out of range, or a non-integer, is an error.
- **`open-roots`** (outline) — `issue outline open-roots <id>`. Prints one
  `<rootId> <version>` line per open linked root, in board order, where
  `<version>` is the root's `sourceOutline` version. A linked root is an
  unarchived root Epic or project-level Story whose `sourceOutline` names
  this outline. It is open when it is an Epic whose `epicStatus` is not
  `done`, or a Story that is not `merged`.
- **`draft set`** (outline) — `issue outline draft set <id> <file>`.
  The outline-check gate's write. The file (`-` reads stdin) is the body.
  When a draft is already open, this replaces its text and keeps
  `{ review, submission }`. When none is open, this opens one owned by the
  single outline check in `checking` for this outline, stored as
  `{ body, review, submission }`. It does not add a version. A non-outline
  id, no open draft and no such check, or more than one such check, is an
  error.
- **`draft approve`** (outline) — `issue outline draft approve <id>`.
  Settles that draft's outline-check gate as `yes`, the same path as
  `issue review outline-check yes`. Prints `settled <version>`.
- **`draft discard`** (outline) — `issue outline draft discard <id>`.
  Settles that draft's outline-check gate as `not-now`, the same path as
  `issue review outline-check not-now`. Prints `settled <version>`. An
  outline with no pending draft is an error.
- **HTTP** (outline body) — `GET /api/issues/:id/outline/body?version=<n>`
  returns `{ version, body }`. `<n>` is a positive integer through
  `bodyVersion`. The latest body is `description.md`; an older body is
  snapshot `<n>`. `GET /api/issues/:id/outline/diff?from=<n>&to=<m>` returns
  `{ from, to, diff }` where `diff` is the same unified diff as
  `issue outline diff` (empty when the bodies match). A non-outline id, a
  missing or non-integer version, or a version past `bodyVersion` is an error.
- **HTTP** (outline draft) — `PUT /api/issues/:id/outline-draft` with
  `{ body }` rewrites the open draft's text and returns
  `{ body, review, submission }`. It does not add a version and does not
  open a draft. `POST /api/issues/:id/outline-draft/approve` with `{}`
  settles the gate as `yes` and returns the settled outline check.
  `DELETE /api/issues/:id/outline-draft` settles the gate as `not-now` and
  returns 204. Unknown fields are refused. While a review-owned draft
  exists, `GET /api/issues/:id` includes `pendingDraft`
  `{ body, review, submission }`. A missing draft, a non-outline id, a gate
  that is not `waiting`, or a draft that matches the saved body on approve
  is an error. Approve's refusal happens before the version is saved. A
  startup migration discards a pending draft that is not review-owned: a
  legacy `draft.md`, or a `draft.json` that does not record `review` and
  `submission`. A review-owned draft is left in place.
- **`version`** (outline get) — `issue outline get <id> version` prints the
  latest integer (`bodyVersion`). Not settable. `issue outline set <id>
  description` (`--file <path|->` or a positional value) saves the next
  version when the text differs and keeps the prior snapshot. The same text
  does not add a version. While a review-owned draft is open, this description
  save and a description patch are refused with `409` `conflict`, and the error
  names the review that owns the draft. With no draft open, the save is unchanged.
  A planner session on the outline uses this
  description save for a revision and does not start reconciliation. A
  context question in that session leaves the saved body unchanged. A new
  planning session grills from its brief and uses this same description
  save for each later version. It does not conclude. Title
  and `partOf` sets do not add a version.

### Global ops

```
issue apply|tree|summary|list
```

- **`apply`** — declarative upsert; see [`apply` doc format](#apply-doc-format).
- **`summary <id>`** — Project → … → target chain for agent bootstrap
  (including Project → Story → Task for a project-level Story).
  (`summary`'s `Workspace:` line remains the bootstrap contract for
  [Project workspace](#project-workspace) resolution.)
- **`tree [id]`** — optional positional `[id]` scopes the subtree (no title
  lookup). Omitted = all projects; project / epic / work root / story scopes the subtree;
  idea / task / outline refused. Under a Project, `tree` interleaves Epics, Ideas, and
  *root* project-level Stories by shared sibling `order` (stacked
  project-level Stories nest under their fork point). An Effort id prints an
  `effort <id>  <title>` line, then each of its work roots in `order` as
  `root <id>  [chips]` (`mergeBase`, `mergePolicy`, `merged`, `released`,
  `queued`) with its Stories and Tasks beneath.
- **`list [kind] [--in <containerId>]`** — optional kind positional filters
  output to one issue kind (`project` | `epic` | `idea` | `root` | `story` | `task` | `review` | `outline`);
  `--in` scopes to a project / Effort / epic / work root / story subtree (idea / task / outline refused;
  omitted = all projects). Both are optional and combinable. JSON shape
  `issues` / `derived` / `problems`, filtered to the same visible id set.
  `--show-archived` unchanged. Label chips / no CLI label filter: see
  [Project labels](#project-labels).

<a id="kind-scoped-get--set"></a>

### Kind-scoped `get` / `set`

Field read/write:

- `issue <kind> get <id> <field>`
- `issue <kind> set <id> <field> [value] [--clear] [--add <ids...>] [--remove <ids...>] [--rename <oldId> <newId>] [--file <path|->] [--reason <text>]`

Field names are camelCase, identical to schema / `issue.json` keys, except
outline `version`, which prints stored `bodyVersion` (the latest body
snapshot — not the content-hash `version` on `read()`). There is no
cross-kind `get`/`set`; shared fields are repeated on each kind that owns them.

Prefer `issue <kind> get <id> <field>` for scalar reads — do not parse
`view` / `summary` / `tree` for a single field.

#### `get`

- Prints the value alone on stdout (composable in `$(...)`).
- Scalars raw; arrays/objects as JSON.
- Unset optional → empty stdout, exit 0. Fields with a schema default print that
  default: an Epic with no blockers prints `[]` (arrays as JSON), not empty
  stdout.
- Readable surface is **wider than set**: any stored field for that kind plus
  derived fields (`epicStatus`, `storyStatus`, `ideaStatus`, `planRoots`, `generatedOutlines`, `readyToDecompose`, `reconciliationNeeded`, `placementLive`, `planNotFinal`, `behind`, `blocked`, `mergeBase`, `mergeBaseRef`, `behindMergeBase`, `mergeSettingsLock`, `worktree`, `openLinkedThreadRoots`, …).
- Includes `description` and `attentionReason` as readable fields.

#### `set`

- Typed coercion + validation; same `update` + `checkIntegrity` write path as
  `apply` / `add`.
- Per-kind **set** allowlists (not a flat shared allowlist). Shared machinery is
  only coerce/dispatch (bool/enum/JSON/array/`--clear`/`--file`/`--reason`).
- `order` is not settable. Story `mergeBase` on **get** is derived; on **set**
  it writes `mergeBaseOverride` on eligible nodes only. Epic and Story
  `mergeBase` and `mergePolicy` sets call `setRootMergeSettings` in `human`
  mode (see [stacked-PR merge model](#the-stacked-pr-merge-model)).
- `attentionReason` is not directly settable (see
  [`needsAttention`](#needsattention)).
- **CLI/UI parity:** `set` can do anything the UI edit form can, including
  *clearing* fields via `--clear` (behaviors below).

##### Set allowlists

| kind | settable fields |
| --- | --- |
| project | `title`, `workspace`, `setupCommand`, `trunk`, `mergePolicy`, `maxImplementingRuns`, `autonomous`, `labels`, `supportingDocs`, `runtime`, `secrets`, `description` |
| epic | `title`, `needsAttention`, `archived`, `partOf`, `blockedBy`, `sourceIdea`, `sourceOutline`, `mergeBase`, `mergePolicy`, `retro`, `labels`, `description` |
| idea | `title`, `archived`, `decompositionGate`, `executionGate`, `outOfBand`, `mergeBase`, `mergePolicy`, `codeApprovalRequired`, `partOf`, `stakeholder`, `planQueuedAt`, `labels`, `description` |
| story | `title`, `needsAttention`, `archived`, `partOf`, `branchName`, `stackedOn`, `sourceIdea`, `sourceOutline`, `coversOutlineVersion`, `locked`, `mergeBase`, `mergePolicy`, `prUrl`, `merged`, `needsRebase`, `review`, `reviewedTasks`, `retro`, `labels`, `description` |
| task | `title`, `assignee`, `needsAttention`, `archived`, `partOf`, `status`, `commits`, `noDiff`, `sourceIdea`, `sourceOutline`, `coversOutlineVersion`, `description` |
| outline | `title`, `archived`, `partOf`, `sourceIdea`, `executionGate`, `codeApprovalRequired`, `outOfBand`, `description` |
| root | `needsAttention`, `archived`, `mergeBase`, `mergePolicy` |

`issue root get <id>` reads `mergeBase` (the stored override), `mergePolicy`
(effective), `merged`, `releasedAt`, `effort`, `mergeSettingsLock`, and the
work-queue fields. Work root `mergeBase` and `mergePolicy` sets go through the
same root merge-settings guard an Epic's do.

`issue task add-commit <taskId> <sha>` appends one full sha to Task `commits`
and refuses a sha already present on that Task. Whole-series replace uses
`issue task set <taskId> commits '<json array>'`.

##### Value parsing

- Enums: literal strings.
- Booleans: only `true` / `false`.
- Arrays (`blockedBy`, `reviewedTasks`, assignment `labels` on epic / idea / story): full replace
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
  - **Clearable scalars** (`assignee`, `branchName`, `stackedOn`,
    `prUrl`, `workspace`, `setupCommand`, `review`, `retro`, `sourceIdea`, `mergeBase`): blanks the field (absent / `null`).
  - **`sourceOutline`**: blanks the field (absent / `null`). Set with a JSON
    object `{ "outline": "<outlineId>", "version": <n> }` (see [Relationships](#relationships)).
  - **`blockedBy`** / **`reviewedTasks`** / assignment **`labels`**: sets `[]` (empty array, not null).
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
  description.md    # the spec/description (for an Epic, the plan; for an Outline, the latest body). GFM; may contain issue: links
  versions/         # outline only; versions/<n>.md is body snapshot n (n starts at 1)
  comments.jsonl    # append-only per-issue comment log, one message object per line
  attachments/      # optional; opaque files for any kind with attachments
```

- `description.md` and `comments.jsonl` are discovered **by convention** from `<id>`
  (there are no path fields, so there can be no dangling file refs). Both are
  optional; absent means empty. An outline's latest body is `description.md`.
  `versions/<n>.md` keeps every saved body. A save whose text matches the
  current `description.md` does not add a version.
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
    be authored before anything exists).

  An id is never *only* a title-slug: once written it is a stable handle
  decoupled from the title, whatever produced it.

An Effort is a directory beside the issue directories. Its work roots,
Stories, and Tasks live inside it and are still addressed by bare id; a
bare id resolves to its nested directory. Each item directory holds the same
files as a top-level issue directory.

```
issues/<effortId>/
  effort.json                 # the Effort record
  idea.md, idea/, outline/    # idea text, idea files, outline versions
  roots/<rootId>/root.json    # one work root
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

## `issue.json` schema

A single kind-discriminated zod schema (`app/server/schemas.ts`) is the one
source of truth for validation, on both read and write. Which fields are present
depends on `kind`.

Common to every kind:

| field | type | notes |
| --- | --- | --- |
| `id` | string | directory name, except a Story review (`review.json`), whose id is the record's `id` |
| `kind` | `"project"` \| `"epic"` \| `"idea"` \| `"story"` \| `"task"` \| `"review"` \| `"outline"` | discriminator |
| `title` | string | non-empty |
| `order` | int | sibling position within its parent group; defaults `0` |
| `createdAt` | ISO string | set at create |
| `updatedAt` | ISO string | bumped on every write |

Common to **Epic / Story / Task** (but **not** Project or Idea):

| field | type | notes |
| --- | --- | --- |
| `needsAttention` | boolean | defaults `false` |
| `attentionReason` | string \| null | defaults `null` |

Project — the common-to-every-kind fields plus:

| field | type | notes |
| --- | --- | --- |
| `workspace` | string? | absolute path to the local git checkout this Project covers; the cwd repo-touching agents run in (see [Project workspace](#project-workspace)) |
| `setupCommand` | string? | optional shell command line run inside a new worktree after creation |
| `trunk` | string | default git ref for derived `mergeBase` when no `mergeBaseOverride` applies; defaults `main` (see [Project trunk](#project-trunk)) |
| `mergePolicy` | `"merge"` \| `"pull-request"` \| `"manual"` \| `"fast-forward"` | Project default for derived policy; defaults `manual` (see [Project merge policy](#project-merge-policy)) |
| `maxImplementingRuns` | int | how many work roots in this Project may hold an implementing slot at once; caps every implementing start, human or automatic; integer ≥ 1; defaults `1` (see [Work queue](#work-queue)) |
| `autonomous` | boolean? | absent until set; when true, creating an Idea with a `stakeholder` queues auto-plan at creation (see [Auto-plan queue](#auto-plan-queue)); `autonomous` governs only auto-plan at creation — auto-start of implementation applies in every Project |
| `labels` | `{ id, color, description? }[]`? | closed catalog of attachable labels; chip text is the kebab `id` (see [Project labels](#project-labels)) |
| `supportingDocs` | `{ vision?, codingStandards?, designSystem?, gateRubric?, verification? }`? | optional pointers to vision / coding standards / design system / gate rubric / verification docs (see [Project supporting docs](#project-supporting-docs)) |
| `runtime` | `{ build?, start?, readiness?, seed?, redeploy?, baseUrl? }`? | optional imperative runtime phase scripts (see [Project runtime](#project-runtime)) |

No `partOf`, no status, no assignee/needs-attention. Its `description.md` is a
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
its Epics' work lands in. It is set with
`issue project set <projectId> workspace <path>` (cleared with `--clear`) and
surfaced on the Project node by both `issue project view` (a `workspace:`
line) and `issue summary` (a `Workspace:` line under the Project). Prefer
`issue project get <projectId> workspace` for a single-field read.

The field exists so the work loop's **repo-touching subagents** (git,
implementor, the implementor's code reviewers, Story review, and the runtime
validator) know where to operate. The **model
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
`workspace` when set; otherwise the line is omitted. For an Idea, the line is the Project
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
`issue epic set <epicId> needsAttention true --reason "Project workspace unset — set it with 'issue project set <projectId> workspace <path>'"`
(substituting the ids) and stop. Attention always lands on the **Epic**: a
Project carries no needs-attention fields, so it is never the target.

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

`autonomous` (boolean, optional) on a Project opts that Project into auto-plan at Idea creation. Absent means false. Set and read it with `issue project get|set <id> autonomous true|false`. The Project settings overview shows it as a toggle labelled **Autonomous**. Only creation triggers auto-plan: creating an Idea with a `stakeholder` in an `autonomous` Project queues planning; setting `stakeholder` on an existing Idea never does.

`planQueuedAt` (ISO string, optional) on an Idea records that the Idea is waiting for the launcher to start auto-plan. It is a system writer: `apply` preserves it, and the only manual write is `issue idea set <id> planQueuedAt --clear`, which dequeues the Idea. `issue idea get <id> planQueuedAt` reads it.

**Enqueue.** In the same write as Idea `create()`: when the new Idea carries a `stakeholder` and its Project's `autonomous` is true, stamp `planQueuedAt` with the current time.

**Effort.** `issue effort add --stakeholder <slug>` and `POST /api/issues` with `kind: "effort"` and `stakeholder` set an Effort's `stakeholder` at creation; the slug must be an allowed agent model. In the same write as Effort creation, when the new Effort carries a `stakeholder` and non-blank idea text and its Project's `autonomous` is true, `effort.json` stores `planQueuedAt` with the current time. An Effort with no idea text is not queued.

**Launcher.** At the start of each launcher pass (before the per-Project work-root drain from [Work queue](#work-queue)), the server drains Ideas carrying `planQueuedAt` across all Projects, oldest first, with no cap. It starts each through `createIssueChannelSession` with channel `planning`, model = the Idea's `stakeholder`, and the title and first prompt that `app/src/features/issues/lib/planning-launch.ts` builds for a stakeholder. It then clears `planQueuedAt`. On failure it clears the field and posts `issue idea comment <id> --role launcher --body "Auto-plan failed to start: <message>"` through the service layer. The Idea stays `captured`, so the human can start it from the button. Queued Efforts drain in the same pass, interleaved with Ideas oldest first. Each starts through `startEffortPlanningSession` with no brief ([Effort planning sessions](#effort-planning-sessions)), and `planQueuedAt` is then removed from `effort.json`. On failure the field is removed and the same launcher comment lands on the Effort. A malformed `effort.json` is logged and skipped.

### Outline channels

An Outline offers three channels: `planning` for planner sessions, `decomposition` for decomposer, reconcile, reconciler, polish, check, and describer sessions, and `mockups` for the mockup author the [planner handoff](#planner-handoff) forks. Each outline session stores its `outlineRole` (`planner`, `decomposer`, `reconcile`, `reconciler`, `polish`, `check`, `describer`, or `mockup-author`) on its conversation meta. A `planner` session runs on `planning`, a `mockup-author` session runs on `mockups`, and every other role runs on `decomposition`. A `decomposition` or `mockups` session always has an `outlineRole`. Issue detail shows Overview by default; Planning (`tab=planning`) and Decomposition (`tab=decomposition`) are channel tabs. A link to the outline page opens Overview. Each tab lists only that channel's sessions. Each entry names its role: Planner, Decomposer, Reconcile, Reconciler, Plan polish, Outline check, or Describer; a mockup-author session is named Mockup author. The server does not start `outlineRole` `reconcile`; a session that already stores that role still lists as Reconcile. A planning session with no stored role is shown as Planner. The roster has no Sessions heading. On Planning or Decomposition, while the other of those two channels has a live run, that reason is said once above the composer, and the run name links to the other tab. On Planning, while a review-owned draft is open, a note links the review that owns the draft. **New planning session** posts `{ brief }` to `POST /api/issues/:id/planning/sessions`. On a phone, that dialog keeps its title on screen. `POST /api/channel-sessions` includes `outlineRole` on an outline session and omits it otherwise.

An outline allows one live run across its three channels. A start on any of them while a session on another is busy is refused with the same `409` `conflict` as a busy predecessor. Its `error` names the busy channel, and the body carries `holderIssueId` and `holderIssueTitle`. A prompt that would start a turn on an idle outline session is refused the same way. That check and the start claim happen in one write step, so a start on another channel sees this turn as busy. A prompt to a session with a live run steers it as usual.

`startOutlinePlanningSession` (`app/server/services/outline-planning-session.ts`) starts a planner, decomposer, reconciler, polish, or check ([Outline check](#outline-check)) session through `createIssueChannelSession` on the channel for its role, with that `outlineRole` and a first prompt, then `startFirstPrompt`, the same way the launcher above starts an Idea.

A one-time migration moves outline sessions from `planning` to `decomposition` when they were started as decomposer, reconcile, or check, and sets that `outlineRole`. Archived sessions move too. The migration reads the role from the opening of each session's first prompt. Other outline sessions stay on `planning`. The session model is `claude-opus-5-5-thinking-high` when the outline's source Idea has a stakeholder whose id contains `opus`, and `cursor-grok-4.7` otherwise. An outline with no source Idea uses `cursor-grok-4.7`.

`POST /api/issues/:id/planning/sessions` with `{ brief }` or `{ brief, researchStory }` starts a new planner session on that outline's `planning` channel. `brief` is a non-empty string. `researchStory`, when present, is a Story id. Any other field is refused. A blank `researchStory`, or one that is not a Story, is an error. The handler calls `startOutlinePlanningSession` for role `planner`. The session title is `Plan <outline title>`. Its first prompt names the `issue-tracker-plan` skill and states `Outline`, `Version` (the latest `bodyVersion`), `Execution gate`, `Code approval required`, `Merge base`, `Merge policy`, `Out of band`, and `Brief`. When `researchStory` is set, the prompt also states `Research story` as that id, immediately before `Brief`. A plan setting the outline does not store is `unset`. The start archives each idle session already on that channel, including the current planner, and an archived session stays listed read-only. A live run on any outline channel is `409` `conflict` before anything is archived. The error names the busy channel. A non-outline id other than an Effort ([Effort planning sessions](#effort-planning-sessions)), a blank or missing `brief`, or a Project with no workspace is an error. The response is `201` `{ id, title, model }`. The planner grills from that prompt, saves later versions with the outline description save, and does not conclude. When the prompt states `Research story`, focused research reads that Story's worktree when `issue story get <storyId> worktree` reports `exists: true`, and otherwise reads that Story's `mergeBase`. When the Story has neither, the planner says so and the session ends with the saved outline unchanged. The message that reports the save names the Story's root and tells the human to run **Update** on it. The root is the Story's Epic when `issue summary <storyId>` prints an `Epic:` line, and the Story itself when it does not. On an open, unmerged Story with `sourceOutline`, the review page's follow-up control and the Story overview toolbar's follow-up action are labeled **Amend outline**. Each opens this brief dialog and posts `{ brief, researchStory }` for that Story's outline. Every other Story keeps the follow-up action that creates an ordinary Idea. A decomposer session requires a version in `1..bodyVersion` and an execution gate of `on` or `off`. Its title is `Decompose <outline title>`. Its first prompt names `_issue-tracker-decomposer.md` and states `Mode` (`decompose`), `Outline`, `Version`, and `Execution gate`. When the start includes `from`, the prompt also states `From` as that version, between `Version` and `Execution gate`. A merge policy, when given, is appended to that prompt. A blank merge policy is refused.

The Decomposition tab starts a decomposer from **Decompose** when the outline is Ready to decompose. The execution-gate control beside Decompose opens on the outline's stored `executionGate` (`auto`, `true`, or `false`; absent is treated as `auto`). **Decompose** saves that value on the outline, then posts `POST /api/issues/:id/outline/decompose`. The body is `{}` when the outline has no linked root. When every linked root is merged or archived and `bodyVersion` is greater than every such root's stamp, the empty state names From as the newest of those stamps (`vN`) and the body is `{ from: N }` with that stamp. A body that carries `executionGate`, `mergePolicy`, or any field other than `from` is refused. `from`, when present, is a positive integer less than `bodyVersion`. The handler reads `executionGate` and `mergePolicy` from the outline and calls `startOutlinePlanningSession` for role `decomposer` on that outline's `decomposition` channel at the latest `bodyVersion`. The prompt's execution gate is `on` when the stored gate is `true`, `off` when it is `false`, and, when it is `auto` or absent, `on` when `codeApprovalRequired` is true and `off` otherwise. A stored merge policy is appended to the prompt; a blank one is refused. The response is `201` `{ id, title, model }`, and that session is selected. The line under the control uses the same execution-gate effect lines as the Idea Planning tab. With `outOfBand` set, that tab's empty state reads **Implemented out of band**, shows the out-of-band toggle, and has no Decompose control; it says that turning the toggle off makes the outline ready to decompose. Turning the toggle off saves `outOfBand: false`. With `outOfBand` not set, the toggle sits beside the execution-gate control beside Decompose. A non-outline id, a body with a field other than `from`, a `from` that is not a positive integer less than `bodyVersion`, or a Project with no workspace is an error. A busy session on any outline channel is `409`, the same refusal as any other outline start. The decomposer does not queue the new root; plan-polish's [release](#plan-release) is what queues it.

`POST /api/issues/:outlineId/roots/:rootId/reconcile` with `{}` starts **Reconcile only** on one open behind linked root. The handler stores `placementChain` `{ root, action: "reconcile", from, version, step: "reconciler" }` — `from` is the root's stamp and `version` is the outline's `bodyVersion` at the start — then calls `startOutlinePlanningSession` for role `reconciler`. The response is `201` `{ id, title, model }` for that session. The first prompt names `_issue-tracker-reconciler.md` and states `Outline`, `Version`, and `Root`. A `Story` field is included only when the start names one; this route does not. A root that is not an open linked root of the outline, or is not behind, is refused. A stored chain, or a busy session on any outline channel, is `409` `conflict`. When the reconciler run ends `finished`, the server sets `step` to `polish` and starts role `polish` on the decomposition channel. That prompt names the `issue-tracker-plan-polish` skill and states `Outline`, `From`, `Version`, and `Root`. When the polish run ends `finished`, the server releases the root with the outline's current gate settings, including when the root already has `releasedAt`, then clears the chain. Any other ending clears the chain and leaves the root's stamp unchanged. A save during the chain does not move `version`, so stamps at that version stay behind the newer body. **Reconcile only** on a behind open linked-work row posts this body while `placementLive` is false, then opens the Decomposition tab. The version cell stays on one line (`v4`, or `v4 · latest` when the stamp is the outline's latest body). Row actions are hidden while `placementLive` is true, and while a review-owned draft is open.

`POST /api/issues/:outlineId/roots/:rootId/update` with `{}` starts **Update** on one open behind linked root. The handler stores `placementChain` `{ root, action: "update", from, version, step: "decomposer" }`, then calls `startOutlinePlanningSession` for role `decomposer` in update mode. The session title is `Update <outline title>`. Its first prompt names `_issue-tracker-decomposer.md` and states `Mode` (`update`), `Outline`, `Version`, and `Root`. When the decomposer run ends `finished`, the server sets `step` to `reconciler` and starts the reconciler on that root at the chain's `version`; from there the chain runs as Reconcile only does, through polish and release. Refusals, the response, and other endings match Reconcile only. While either chain is stored, a decompose-mode decomposer start, from **Decompose** or conclude, is `409` `conflict`, so the chain's own decomposer is the only one that can advance it. **Update** sits after **Reconcile only** on the same rows, posts this body, and opens the Decomposition tab.

**Effort placement.** `placeOutline(effortId, rootId, { action })` (`app/server/services/effort-placement.ts`) places an Effort's latest outline version on its work from one of its work roots and resolves to `{ sessionId }`. `POST /api/issues/:effortId/roots/:rootId/update`, `/reconcile`, and `/redecompose` with `{}` call it and answer `201` `{ sessionId }`. A body with any field, a root that is not a work root of that Effort, an Effort with no outline, or a Project with no workspace is an error; `/redecompose` on an id that is not an Effort is `404`. **Update** and **Reconcile only** need that root unarchived, unmerged, and [behind](#derived-state). They store the chain on the Effort as `placementChain` in `effort.json` and run it as on an outline: decomposer in update mode (Update only), reconciler, polish, then release with the Effort's gates. The chain's `from` is the oldest `coversOutlineVersion` among the root's open Stories, omitted when one of them has none; `version` is the latest outline version at the start. **Redecompose** needs every work root of the Effort merged or archived, and the latest outline version newer than the newest `coversOutlineVersion` in each root. It starts a decompose-mode decomposer that mints a new work root in the same Effort. Sessions run on the Effort's `decomposition` channel, titled `Update <effort title>`, `Reconcile <effort title>`, `Polish <effort title>`, and `Decompose <effort title>`. Each first prompt states `Effort` where an outline's states `Outline`, plus `Root` (the work root) for Update, Reconcile only, and polish; polish omits `From` when the chain has none. The Redecompose prompt states `Mode` (`decompose`), `Effort`, `Version`, `From` when any root covers a version (the newest such version), `Previous root` (the root it was started from), and `Execution gate` resolved from the Effort's `executionGate` and `codeApprovalRequired`. A stored chain, or a busy session on any of the Effort's outline channels, is `409` `conflict`.

A decomposer in `update` mode takes `Mode` (`update`), `Outline`, `Version`, and `Root`. It reads the root's whole subtree and diffs the outline from each issue's own stamp through `Version`. It places new Stories and Tasks where they belong, stamps them at `Version`, and leaves existing Epic and Story descriptions unchanged. Open work whose scope the diff removes or changes is archived when unstarted (a `todo` Task, or a Story with no `branchName`), and changed scope gets a replacement placed at `Version`. Other such work gets `needsAttention` with a reason naming the outline version and the removed or changed `##` section (`agents/_issue-tracker-decomposer-update.md`).

**Roles.** The review tasker creates review-driven Tasks with thread links and stamps those Tasks at the settled outline version; it edits nothing. A decomposer in `decompose` mode creates one new Epic or project-level Story and stamps that root at its Version; it edits nothing. When the prompt names `From`, that root covers the diff from that version through Version; otherwise it covers the outline version. Gate settings and merge base are the ones a decompose without `From` already uses. A decomposer in `update` mode creates new Stories and Tasks under an existing root, archives obsolete unstarted work, flags obsolete in-progress work, and stamps that new work at its Version. The reconciler creates nothing; it edits open Epic and Story descriptions and stamps the issues it refreshes at its Version. An issue already stamped at a run's Version covers its part of the outline diff. No run hands another a list of Tasks it already created.

The Outline Overview property panel leads with three editable rows: execution gate, code approval required, and out of band. Each row is a control, and a change is saved immediately. The rows stay writable while a placement chain is in progress and while the outline is archived. The Decomposition tab's empty state keeps its own execution-gate and out-of-band controls. A placement chain's release reads `executionGate` and `codeApprovalRequired` from the outline when polish finishes, so changing these rows before **Update** is what that release applies.

The outline detail page shows the pending draft between Linked work and Outline body, without moving those cards. The heading sits beside a **from review** link to the review that owns the draft. The editor rewrites the open draft's text and is refused when none is open; edits do not add a version. **Discard** and **Approve** sit over that text. **Discard** asks for confirmation, then settles the outline-check gate as `not-now`. **Approve** settles it as `yes`. Both are the same server path as `issue review outline-check`.

### Effort planning sessions

An Effort offers the three outline channels (`planning`, `decomposition`, and `mockups`) under its Effort id, with one live run across them as on an Outline. A busy refusal's `holderIssueTitle` is the Effort's title.

`POST /api/issues/:id/planning/sessions` on an Effort id takes `{}` or `{ brief }`; any other field is refused. The handler calls `startEffortPlanningSession` (`app/server/services/effort-planning-session.ts`), which starts a session with `outlineRole` `planner` on the Effort's `planning` channel, titled `Plan <effort title>`. Every first prompt states `Effort`, `Decomposition gate`, `Execution gate`, `Code approval required`, `Merge base`, `Merge policy`, and `Out of band`; a setting the Effort does not store is `unset`.

- **Without `brief`** the session grills the idea and saves outline version 1 with `issue effort outline set`. An Effort that already has a saved version is `409` `conflict`. The prompt opens as an Idea's planning prompt does: with `issue-tracker-auto-plan` and `Stakeholder model` when the Effort has a `stakeholder`, and with `issue-tracker-plan` otherwise. The model is the Effort's `stakeholder` when set.
- **With `brief`** the session is a follow-up. A blank `brief`, or an Effort with no saved version, is an error. The prompt names `issue-tracker-plan` and adds `Version` (the latest saved version) after `Effort`, then `Brief` last.

A follow-up, and a grill on an Effort with no `stakeholder`, take the outline planner model rule above, read from the Effort's `stakeholder`. The start archives each idle session on that channel. A Project with no workspace is an error. The response is `201` `{ id, title, model }`. A follow-up does not conclude. The grill concludes the Effort after it saves outline version 1 ([Conclude](#conclude)).

**Initialize outline from work.** `POST /api/issues/:effortId/outline/describe` with `{}` calls `startDescriber` (`app/server/services/effort-describer.ts`) and answers `201` `{ sessionId }`. It starts a session with `outlineRole` `describer` on the Effort's `decomposition` channel, titled `Describe <effort title>`, on the outline planner model rule above. Its first prompt names `_issue-tracker-describer.md` and states `Effort`. There is no grill. The describer writes the outline from the Effort's work roots, Stories, and Tasks, saves it as version 1 with `issue effort outline set`, and stamps every Story and Task in those roots `coversOutlineVersion` 1, so a later outline version shows the roots behind. `# Background` describes the codebase without the work and the shortcoming it addresses; `# Implementation` describes what the work roots implement. A body with any field, an Effort with no work root, or a Project with no workspace is an error; an Effort that already has an outline, or a busy session on any of its outline channels, is `409` `conflict`; an id that is not an Effort is `404`. The Effort page's canonical spec shows **Initialize outline from work** only while the Effort has a work root and no outline. It is disabled while any of the Effort's agent channels has a live run, and a start opens the Decomposition tab.

A mockup round in an Effort planning session takes the Effort id as both its issue and its outline id. `npm run mockup-promote -- --mode chosen` onto an Effort stores the chosen captures and live bundle in the Effort's `outline/` directory under their exact names. It prints no embed lines, since that directory has no attachments route.

`issue summary <effortId>` and the `issue_read` `summary` operation print the Project section, then `Effort: <id> — <title>`. `Workspace:` is the Project workspace.

<a id="conclude"></a>

### Conclude

`issue idea conclude <ideaId> --outline <outlineId> --code-gate-verdict <gated|start>` ends planning. `POST /api/issues/:ideaId/conclude` with `{ outlineId, codeGateVerdict }` is the same write and returns `201` `{ concludedAt, sessionId? }`. A body with any other field, a missing `outlineId`, or a verdict other than `gated` or `start` is an error. One serialized write records `codeApprovalRequired` (`true` exactly when the verdict is `gated`) on the Idea and on the outline, copies the Idea's `executionGate`, `mergeBase`, `mergePolicy`, and `outOfBand` onto the outline, sets the outline's `concludedAt`, and archives the Idea. `decompositionGate` stays on the Idea and is not copied. The write registers the [planner handoff](#planner-handoff): the Idea is archived and the outline carries `concludedAt` while that Idea's planning run is still the concluding run. The handoff itself runs when that run ends.

The write refuses when the Idea is already archived, or when the outline has a live run on any of its channels. A live run is the existing `409` `conflict`, and the error names the busy channel. It also refuses when the outline's `sourceIdea` is not this Idea.

When the Idea's `outOfBand` is true or its `decompositionGate` is true, conclude starts nothing. Otherwise, after the write commits, conclude starts a decomposer on the outline's `decomposition` channel at the current `bodyVersion`. That start reads `executionGate` and `mergePolicy` from the outline just written. The prompt's execution gate is `on` when the stored gate is `true`, `off` when it is `false`, and, when it is `auto`, `on` when `codeApprovalRequired` is true and `off` otherwise. A failed start leaves the write committed; the error says the Idea concluded and the decomposer did not start. This archive does not enqueue work roots and does not lower merge policy.

A zero exit prints `concludedAt`, then the decomposer session id when one started.

`issue effort conclude <effortId> --code-gate-verdict <gated|start>` ends planning on an Effort. `POST /api/issues/:effortId/conclude` with `{ verdict }` is the same write and returns `201` `{ concludedAt, sessionId? }`. `verdict` is `gated` or `start`. A body with any other field, or a verdict other than those two, is an error. One serialized write records `codeApprovalRequired` (`true` when the verdict is `gated`, `false` when it is `start`) and `concludedAt` on the Effort, and leaves the Effort unarchived. It refuses when the Effort is archived, already has `concludedAt`, has no saved outline, or has a live run on any of its outline channels. A live run is the existing `409` `conflict`, and the error names the busy channel.

When the Effort's `outOfBand` is true or its `decompositionGate` is true, conclude starts nothing. Otherwise, after the write commits, conclude starts a decomposer on the Effort's `decomposition` channel. The session title is `Decompose <effort title>`. Its first prompt names `_issue-tracker-decomposer.md` and states `Mode` (`decompose`), `Effort`, `Version` (the latest saved outline version), and `Execution gate`. The prompt's execution gate is `on` when the stored gate is `true`, `off` when it is `false`, and, when it is `auto`, `on` when the `codeApprovalRequired` just written is true and `off` otherwise. A stored merge policy is appended. A placement already stored on the Effort, or any other failed start, leaves the write committed; the error says the Effort concluded and the decomposer did not start. A zero exit prints `concludedAt`, then the decomposer session id when one started.

**Ready to decompose** is derived. `issue outline get <outlineId> readyToDecompose` prints `true` or `false`. It is true when `concludedAt` is set, `outOfBand` is not true, no decomposition session on the outline has a live run, and either no root Epic or project-level Story stores `sourceOutline` for this outline, or every such root is merged or archived and `bodyVersion` is greater than every such root's stamp. A Story is merged when stored `merged` is true or derived `storyStatus` is `merged`. An Epic is merged when derived `epicStatus` is `done`. An archived root is closed either way. It stays true after a failed auto-start and becomes false when a decomposer session's run is live. The Decomposition tab's empty state reads **Ready to decompose** when it is true. When readiness is the closed-roots case, that empty state names From as the newest stamp among those roots. The cockpit section **Outline work to place** lists each outline once when it is ready to decompose or has a behind open root, using that page's section, project grouping, and row pattern. The row is omitted while `placementLive` is true. Each row opens the outline Overview. The cockpit group of epics and stories that can start implementation is labeled **Ready for implementation**.

**Reconciliation needed** is derived. `issue outline get <outlineId> reconciliationNeeded` prints `true` or `false`. It is true when any open linked root is behind the current version. Otherwise it is false. Behind stays derived from each root's `sourceOutline`. A planner revision saves the next version with `issue outline set <id> description` and does not start reconciliation. When an amended submission becomes `done`, review-driven draft publish starts the reconciler on the outline's `decomposition` channel at the settled version with that review's Story. Plan polish does not run, and the coordinator continues when the reconciler run ends.

<a id="planner-handoff"></a>

**Planner handoff.** The handoff runs when a run settles on a non-archived `planning` conversation of an archived Idea that concluded onto an outline: the Idea is the `sourceIdea` of an outline with `concludedAt` set. When that run's end starts a queued pending message, the handoff waits for that turn to settle. The handoff creates the outline's planner session on its `planning` channel with `outlineRole` `planner` and the title `Plan <outline title>`, through the Idea's Planning conversation's last transcript seq, so it includes the planner's final reply. Its `forkedFrom` is the Idea's Planning conversation and its `forkedAtSeq` is that last seq. The handoff starts no run. It archives any earlier planner session on the outline, which stays listed read-only, and the Idea's Planning conversation.

| Planning mode | Outline planner session | Idea keeps |
| --- | --- | --- |
| Human-driven grill (no `stakeholder`) | a fork of the Idea's Planning root: its transcript, delegations, and agent context, with the root's model and a fresh agent id | the planner transcript |
| Auto-plan (`stakeholder` set) | the planner the stakeholder delegated to, continued as a root: the last `issue-tracker-planner-*` role the Planning root delegated to directly. It keeps that planner's agent context under a fresh agent id, stores that role as `role`, and uses the role's model pin. Its transcript is each prompt the stakeholder delegated to that planner, followed by the planner's messages in that run. | the stakeholder transcript, including its kickoff |

When the Idea's Planning conversation delegated to `issue-tracker-mockup-author`, at any depth, the same handoff also forks that mockup author onto the outline's `mockups` channel. The fork is the last such agent delegated to, with `outlineRole` `mockup-author` and the title `Mockups <outline title>`. It is continued as a root agent the way auto-plan continues its planner: it keeps that agent's context under a fresh agent id and stores `role` `issue-tracker-mockup-author` with that role's model pin. Its transcript is each prompt delegated to that agent, followed by its messages in that run. Its `forkedFrom` is the Idea's Planning conversation and its `forkedAtSeq` is that conversation's last seq. It starts no run. The handoff archives any earlier `mockups` session on the outline and binds the new session to the outline's Storybook ([Routing](#outline-mockups)), so `/mockups/<conversationId>/` uses its id. When the conversation ran no mockup author, the handoff creates no mockups session and leaves the binding as it is. While the outline's Storybook is running, a handoff with a mockup author is refused before anything is written.

A failed handoff leaves the Idea's Planning conversation unarchived and appends the error to it.

After conclude, the server refuses planning on the archived Idea. `createIssueChannelSession` refuses a `planning` session on an archived Idea, and `POST /api/conversations/:id/messages` refuses a prompt to an archived Idea's `planning` conversation, live or idle. Both are `409` `conflict`. The stakeholder's audit still lands on the archived Idea: the decision-summary attachment and the standout-decisions comment. The stakeholder does not resume as the planner.

<a id="plan-release"></a>

### Plan release

`issue release <rootId>` marks a work root's plan final. Plan-polish runs it as its last step on an Epic or project-level Story that stores `sourceOutline`, so it runs when decompose finishes. The decomposer does not queue the root itself. One serialized write sets the root's `releasedAt` and reads `executionGate` and `codeApprovalRequired` from the outline its `sourceOutline` names:

- When `codeApprovalRequired` is true, the root and any descendant whose effective merge policy ranks above `manual` are lowered to `manual` (see [Code-gate lowering](#code-gate-lowering)). This holds whatever the execution gate says.
- When the execution gate says start (`false`, or `auto` with `codeApprovalRequired` not true), the root joins the back of its Project's [work queue](#work-queue). A root that manual enqueue would refuse (archived, finished, already queued or parked, holding a slot, or `blockedBy` a root that is neither queued nor finished) is released and left unqueued, with no `needsAttention`. `true`, or `auto` with `codeApprovalRequired` true, leaves the root unqueued for a human start.

On a work root (kind `root`), release reads `executionGate` and `codeApprovalRequired` from the root's Effort instead, and applies them the same way.

The launcher picks up a queued root on its next pass. A root that already carries `releasedAt` is left as it is: a second release changes neither the queue nor merge policy, and prints the stored `releasedAt`. Release refuses a Story inside an Epic, a root with no `sourceOutline`, and an outline with no `executionGate` (its Idea has not concluded). A zero exit prints `releasedAt`.

Archiving an Idea leaves the work queue and stored merge policies untouched.

A one-time migration sets `releasedAt` on every Epic and project-level Story whose source Idea is already archived. For each outline whose source Idea is archived and that stores no `executionGate`, it copies that Idea's `executionGate`, `codeApprovalRequired` (absent counts as `false`), `mergeBase`, `mergePolicy`, and `outOfBand` onto the outline, without setting `concludedAt`. Every other outline with no stored `outOfBand` gets `outOfBand: false`.

### Work queue

`workQueuedAt` (ISO string, optional) on an Epic or a project-level Story records when the work root joined the queue. `workQueuePosition` (positive integer, optional) is its place among that Project's queued roots. `workParkedAt` (ISO string, optional) is set while the root is parked. All three are system writers: `apply` preserves them, and kind `set` does not accept them. `issue epic|story get <id> workQueuedAt`, `issue epic|story get <id> workQueuePosition`, and `issue epic|story get <id> workParkedAt` read them. Roots that already carry `workQueuedAt` and lack `workQueuePosition` receive positions in `workQueuedAt` order, id as the tie-break, per Project, after any position already stored.

`maxImplementingRuns` (integer ≥ 1, default `1`) is the per-Project cap on held slots, and it covers every implementing start, human or automatic. Set and read it with `issue project get|set <id> maxImplementingRuns <n>`. The Project settings overview shows it as a number field.

**Slots.** A work root holds one of its Project's slots while it has a non-archived `implementing` session, is not archived, is not finished, and is not parked. A Story is finished when merged or Ready to land; an Epic when done or when every unmerged child Story is Ready to land. A paused root keeps its slot. A parked root (`workParkedAt`) keeps its implementing session and holds no slot. A queued root carrying `needsAttention` holds a slot even when it has no implementing session, which keeps a failed start among the active slots. `createIssueChannelSession` refuses a new `implementing` session with `409` code `no-free-slot` while the Project's slot-holding roots number `maxImplementingRuns`, unless the work root already holds a slot. Lowering `maxImplementingRuns` below the held count stops nothing; no new start succeeds until the count is under the cap.

**Release.** Each launcher pass first archives every idle non-archived `implementing` session on a finished work root, so the root holds no slot. Release skips a busy session and retries after the run settles: each settled run schedules a debounced launcher pass, as an issues watcher frame does. Work appended later puts the root back in Ready, and its next start opens a fresh coordinator session.

**Enqueue.** [Release](#plan-release) stamps `workQueuedAt` with the current time and appends `workQueuePosition` (one past the highest position already in that Project) on the work root when the execution gate says start, in the same write that sets `releasedAt`.

A successful launcher start clears that root's `workQueuedAt`, `workQueuePosition`, and `workParkedAt` after the implementing prompt has started. Creating an implementing session through the channel route clears them when the session is created.

**Manual enqueue.** `POST /api/issues/:id/queue` queues an unarchived, unfinished Epic or project-level Story that is not already queued and does not hold a slot, and returns that root. Every `blockedBy` root must already be queued (waiting, holding a slot, or parked) or finished (done, merged, or ready to land). Otherwise the route refuses with `409` and `Blocked by <title>, so it must be queued after it`, naming the first offending blocker. The cockpit **Ready for implementation** group, the implementing channel, and issue-detail overview enqueue through this route and do not create `implementing` sessions. When the root is eligible to start (`blocked` and `planNotFinal` both false) and a slot is free, this request joins the launcher drain and waits for a pass that began after its queue write, so the start happens before the response. A root that holds a slot is resumed or messaged on its existing coordinator; that message is not appended to a new start.

**Manual dequeue.** `DELETE /api/issues/:id/queue` removes a waiting or parked work root from its Project queue (clears `workQueuedAt`, `workQueuePosition`, and `workParkedAt`) and returns that root. Roots that hold a slot — running, paused, or queued with `needsAttention` after a failed start — are refused with `409`. The cockpit Queue view dequeues waiting rows and parked rows through this route with no confirmation.

**Reorder.** `PUT /api/issues/:id/queue/position` with `{ index }` (zero-based among that Project's waiting roots) moves a waiting root to that index and returns `{ order }`, the Project's waiting root ids in `workQueuePosition` order. An index that is not an integer in `0 .. count-1` is `400`. A root that is not waiting is `409`. A result that would put a waiting root ahead of one it is `blockedBy` is `409` with `Blocked by <title>, so it must be queued after it`, naming the first offending blocker. The cockpit Queue view drags waiting rows by a `GripVertical` handle through this route and shows that refusal with the error toast; the row snaps back.

**Pause.** The cockpit Queue view shows a `Pause` icon on each running root. It cancels that root's live implementing turn; the root keeps its slot. The implementing composer's control that cancels the live turn is that same `Pause`.

**Resume.** A `Play` icon on a paused root sends `Resume coordination to complete any unfinished tasks.` into that root's non-archived implementing session. When that session is awaiting a human, or the root has `needsAttention`, `Play` opens the root's detail page instead of sending.

**Park.** `POST /api/issues/:id/queue/park` sets `workParkedAt` on a paused work root — a slot holder with no live implementing turn — and returns that root. The implementing session stays, and the root leaves the slot count. A running root, a root that does not hold a slot, and a root that is already parked are `409`. The cockpit Queue view shows a `SquareParking` icon on each paused row. Parked rows sit above running rows. The row and its title are dimmed.

**Unpark.** `POST /api/issues/:id/queue/resume` clears `workParkedAt` and `needsAttention`, archives that root's non-archived implementing sessions, and places the root first among the Project's waiting roots. `workQueuedAt` stays when already set and is otherwise stamped with the current time. The route returns that root. A root that is not parked is `409`. A parked root has no live turn, so a busy implementing session there refuses the unpark with `409`. A result that would put the root ahead of a waiting root it is `blockedBy` is `409` with `Blocked by <title>, so it must be queued after it`. `Play` on a parked row and on that root's issue detail overview both call this route. The paused-root resume message is not sent; the root waits for a new implementing start.

**Launcher.** The server process drains the queue on boot, on each issues watcher frame, and on each manual enqueue. Launcher passes are single-flight: a drain requested while a pass runs adds one more pass after it, and passes never overlap. For each Project, while its slot-holding roots number fewer than `maxImplementingRuns`, it starts the queued work root with the lowest `workQueuePosition` whose derived `blocked` and `planNotFinal` are both false. Blocked roots keep their position and are skipped. The start goes through `createIssueChannelSession` with channel `implementing`, title `Implement <title>`, and only the work-loop start message. A `no-free-slot` refusal (another start took the last slot) leaves the root queued. Any other `409` (that work root already has an active implementing run) only clears `workQueuedAt`, `workQueuePosition`, and `workParkedAt`. Any other failure leaves `workQueuedAt`, `workQueuePosition`, and `workParkedAt` in place and sets `needsAttention` with reason `Auto-start failed: <message>`. The root holds its slot. The launcher does not retry that start until `needsAttention` is cleared; the next pass then starts it again.

### Project trunk

A Project's `trunk` is the default git ref for derived `mergeBase` when no
`mergeBaseOverride` applies. It is set with
`issue project set <projectId> trunk <ref>` and read with
`issue project get <projectId> trunk`. It defaults to **`main`** so existing
Projects are unaffected. Root Stories and Epics may override it via
imperative `mergeBase` (stored as `mergeBaseOverride`); first-layer Epic
Stories inherit the Epic's override — see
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
the integration steps `finish-branch` runs after pushing the Story branch. It
can be set on **Project**, **Epic**, and **Story** nodes (not Task). Project
`mergePolicy` defaults to **`manual`**, matching today's posture where a human
opens and merges PRs.

**Per-node storage.** Set with `issue project set <projectId> mergePolicy
<policy>`, `issue epic set <epicId> mergePolicy <policy>`, or `issue story set
<storyId> mergePolicy <policy>`. Project stores a required value; Epic and Story
store an optional override (absent means inherit). Epic and Story writes go
through `setRootMergeSettings` in `human` mode (eligibility, lock, and
`mergeSettingsLock` — see [the stacked-PR merge model](#the-stacked-pr-merge-model)).
`inherit` or `--clear` on an Epic or Story clears the override. Project
`mergePolicy` stays on the project set path and cannot be cleared.

**Effective policy.** Each node has an **effective** policy: its stored value
when set, otherwise inherited from its parent — Epic → Project; root Story →
Epic or Project; stacked Story → parent Story. On **get**, `issue story get
<storyId> mergePolicy` and `issue epic get <epicId> mergePolicy` return the
derived effective value; `issue project get <projectId> mergePolicy` returns
the stored Project default.

**Ceiling lattice.** At set time, `mergePolicy` patches are hard-rejected when
a node's effective policy would exceed its **ceiling** (the parent's effective
policy), or when lowering a parent would leave a descendant above the new
ceiling. The danger order is `manual < pull-request < merge < fast-forward`
(`MERGE_POLICY_RANK` in `app/server/fields.ts`). A root-level Epic or Story
with an explicit non-trunk `mergeBaseOverride` has no ceiling and instead
becomes the ceiling for its descendants; first-layer Epic Stories inherit the
Epic's base rather than carrying their own override, so they stay ceilinged by
the Epic.

<a id="code-gate-lowering"></a>

**Code-gate lowering.** When [release](#plan-release) reads
`codeApprovalRequired: true` on the root's outline, the root and each
descendant whose effective merge policy ranks above `manual`, or above its
new ceiling, are lowered to `manual` in the same serialized write as
`releasedAt`. Nodes already at effective `manual` are left without a
redundant stored override. Nothing raises merge policy back.

The work loop **always** finishes a Story by spawning the git subagent in
`finish-branch` mode; the coordinator never reads or branches on `mergePolicy`.
Only the git subagent interprets it, from `issue story get <storyId>
mergePolicy` (the Story's effective policy), so there is exactly one reader and
the skill can never contradict the field. `finish-branch` runs in the Project
workspace (same cwd rules as above). **Push is always safe** — saving work on
the Story's own branch is harmless — so finish-branch **always pushes the Story
branch first**; `mergePolicy` selects only what happens beyond that push:

- **`manual`** — push the Story branch, then stop (no PR, no merge). A human
  opens and merges the PR later. (Default.)
- **`pull-request`** — after the push, open a **draft** PR against its derived
  `mergeBase`, then record the url via `issue story set <storyId> prUrl <url>`.
  It does **not** wait for merge or set `merged`, so the Story derives to
  `pr-open`. Landing that PR through the tracker is
  **`issue merge <storyId>`** (or `issue story merge`): after `gh` reports a
  successful merge it sets `merged` via the validated service layer; that
  `merged` write carries **flag stale children** (below). A failed `gh` merge
  writes nothing. Setting `merged` does not write child
  `mergeBase` keys — children re-derive on the next read; GitHub retargets
  open child PRs and the tracker runs no PR-base command.
- **`merge`** — after the push, merge the Story's git branch into its derived
  `mergeBase`, push that ref, and set `merged` via
  `issue story set <storyId> merged true` (Story derives to `merged`). This is
  the local, no-PR integration path. Setting `merged` does not write child
  `mergeBase` keys — children re-derive on the next read (see
  [stacked-PR merge model](#the-stacked-pr-merge-model)). When a parent lands,
  **GitHub retargets** open child PRs; the tracker only updates metadata —
  finish-branch never runs `gh pr edit --base` (or any PR retarget CLI).
- **`fast-forward`** — after the push, fast-forward the derived `mergeBase` to
  the Story's tip (`git merge --ff-only <branchName>`), push that ref, and set
  `merged` via `issue story set <storyId> merged true` (same end state as
  `merge`). Unlike `merge`, this lands the Story's commits directly on the base
  with no merge commit. If the base has advanced so a fast-forward is
  impossible, escalate (`needsAttention`) rather than force-merging — see
  **Failure and recovery**. Ranks highest on the merge-policy danger order (Epic
  **work-on-existing-branches**).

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
`merged` write. It never rebases those Stories. `manual` and
`pull-request` (without `issue merge`) do not advance a base and never flag.

**Resumable / idempotent.** The work loop is resumable, so finish-branch may run
twice for the same Story. Before acting, the git subagent reads the Story's
`prUrl` / `merged` (via `issue story get <storyId> prUrl` /
`issue story get <storyId> merged`). When the policy's integration end state
already holds — `merged` set for `merge` or `fast-forward`, `prUrl` set for
`pull-request` — it does not open a duplicate PR or re-merge / re-push the
base. For `merge` / `fast-forward` with `merged` already set, the finisher's
`merged` write is a no-op (unchanged JSON), so stale siblings are not
re-flagged. **`pull-request`** with `merged` already set: re-running
`issue merge` fails because `gh pr merge` refuses an already-merged PR and
the tracker write never runs — fix the missing base, then record the merge
with `issue story set <storyId> merged true`, which retries the cascade through
the same flip. **`manual`** has no metadata end state; a re-run just re-pushes
the Story branch (harmless).

**Failure and recovery.** On failure the git subagent raises attention on the
Story (`issue story set <storyId> needsAttention true --reason "…"`) and
stops. A `merge` conflict is aborted (`git merge --abort`) so the `mergeBase`
ref is never left half-merged; but a *completed* local merge whose `push`
failed is left in place — with `merged` still unset it is exactly the resumable
state above, so the retry just re-pushes. A `fast-forward` that cannot proceed
because the base advanced leaves the base untouched and escalates with a reason
that rebase is needed — never partial state.

### Project labels

A Project owns a **closed catalog** of colorful labels; Epic, Idea, and Story
issues may carry **assignments** that are ids from that catalog. Tasks and
Projects never carry assignment arrays (Project holds the catalog only).

**Catalog shape** (Project `labels`):

| field | type | notes |
| --- | --- | --- |
| `id` | kebab string | chip text; unique within the Project catalog |
| `color` | `#RRGGBB` | six hex digits only (case-insensitive) |
| `description` | string? | optional; max 120 characters when present |

**Assignments** (Epic / Idea / Story `labels`): `string[]` of catalog ids —
unique, order preserved. Multi-label. Assigning an id absent from the
containing Project's catalog is refused (labels are never created on the fly
from an issue edit). Integrity reports unknown assignment ids as problems.

**Catalog mutations** (same write as the catalog change):

- **Remove / clear** — dropping catalog entries strips those ids from every
  Epic / Idea / Story assignment in the Project.
- **Rename** (`oldId` → `newId`) — rewrites the catalog entry's `id` and
  retargets matching assignments; refused if `newId` already exists in the
  catalog (or is not kebab-safe).

**CLI.** Kind-scoped `get` / `set` only:

- Catalog: `issue project get|set <id> labels` with `--add` (JSON object upsert
  by `id`), `--remove <ids...>`, `--rename <oldId> <newId>`, `--clear`.
- Assignments: `issue epic|idea|story get|set <id> labels` with
  `--add|--remove|--clear` (and positional JSON array replace).

**Readouts.** `issue <kind> view` prints `labels: id1, id2` when non-empty
(Project: catalog ids; Epic / Idea / Story: assignment ids). `issue tree`
appends `labels=id1,id2` on Epic / Idea / Story rows when non-empty.
`issue summary` omits labels. No CLI `--label` (or similar) filter.

**`apply`.** Catalog and assignments are **imperative only**; `apply`
preserves both (same class as `workspace` / `mergePolicy` / `assignee`).

Epic — the Epic/Story/Task needs-attention common fields plus:

| field | type | notes |
| --- | --- | --- |
| `partOf` | string | the Project id (required) |
| `blockedBy` | string[] | other Epic ids in the same Project that must finish first; defaults `[]`; the only cross-Epic edge |
| `mergeBaseOverride` | string? | optional; set via imperative `mergeBase`; first-layer Stories inherit this as their derived `mergeBase` (see [stacked-PR merge model](#the-stacked-pr-merge-model)) |
| `sourceIdea` | string? | optional; names one Idea in the same Project this Epic was planned from (see [Relationships](#relationships)) |
| `sourceOutline` | `{ outline, version }`? | optional; outline id and one of its versions in the same Project (see [Relationships](#relationships)) |
| `mergePolicy` | `"merge"` \| `"pull-request"` \| `"manual"` \| `"fast-forward"`? | optional stored override; effective value derived on get (see [Project merge policy](#project-merge-policy)) |
| `retro` | `"in-progress"` \| `"done"`? | absent until set; informational record that retro ran (`in-progress` while mining, `done` after terminal comment); no workflow branches on it |
| `labels` | string[]? | assignment ids from the Project catalog; unique, order preserved (see [Project labels](#project-labels)) |
| `workQueuedAt` | ISO string? | when this Epic joined its Project's queue; system writer; get only; `apply` preserves (see [Work queue](#work-queue)) |
| `workQueuePosition` | positive integer? | this Epic's place in its Project's queue; system writer; get only; `apply` preserves (see [Work queue](#work-queue)) |
| `workParkedAt` | ISO string? | set while this Epic is parked; system writer; get only; `apply` preserves (see [Work queue](#work-queue)) |
| `releasedAt` | ISO string? | when this Epic's plan was released; system writer; get only; `apply` preserves (see [Plan release](#plan-release)) |

Idea — the common-to-every-kind fields plus:

| field | type | notes |
| --- | --- | --- |
| `partOf` | string | the Project id (required) |
| `archived` | boolean | defaults `false`; see [Archived visibility](#archived-visibility) |
| `decompositionGate` | boolean | defaults `false`; stays on the Idea and is not copied to the outline; when false, [conclude](#conclude) auto-starts decomposition unless `outOfBand` is true; when true, conclude starts nothing; written by the human; no `stakeholder` required |
| `executionGate` | `"auto"` \| boolean | defaults `"auto"`; `true` holds the root for a human start; `false` starts it when the work is ready; `"auto"` follows the code-gate verdict (`gated` waits, `start` starts); written by the human; no `stakeholder` required; [conclude](#conclude) copies it onto the outline |
| `outOfBand` | boolean | defaults `false`; when true, the outline is implemented outside the tracker; written by the human |
| `mergeBase` | string? | optional branch the plan builds on; a set value is honored by `issue-tracker-plan` (**Merge-base first**); absent until `issue idea set <id> mergeBase <branch>` or a launch from the planning tab writes the tab's control; that control defaults to the Project trunk; create leaves it unset; `apply` preserves |
| `mergePolicy` | `"merge"` \| `"pull-request"` \| `"manual"` \| `"fast-forward"`? | the merge policy chosen in the grill, stored when the merge base is not trunk; `--clear` / JSON `null` clears it; `apply` preserves |
| `codeApprovalRequired` | boolean? | absent until set; `true` exactly when the code-gate verdict is `gated`; [conclude](#conclude) records it on the Idea and copies it onto the outline; `apply` preserves |
| `stakeholder` | string? | optional agent model slug; set means an agent holds the stakeholder seat; unset means the product owner takes it personally and drives the grill (see [Roles](#roles)) |
| `planQueuedAt` | ISO string? | set when an autonomous Project's Idea create queues auto-plan; system writer; clear dequeues (see [Auto-plan queue](#auto-plan-queue)) |
| `labels` | string[]? | assignment ids from the Project catalog; unique, order preserved (see [Project labels](#project-labels)) |

No assignee, needs-attention, stored status, worktree, or comments. Derived
**`ideaStatus`**, **`planRoots`**, and **`generatedOutlines`** on get / tree /
list (see [Derived state](#derived-state)). Leaf under a Project;
shares the Project-child `order` space with Epics and root project-level Stories.

Outline — the common-to-every-kind fields plus:

| field | type | notes |
| --- | --- | --- |
| `partOf` | string | the Project id (required) |
| `archived` | boolean | defaults `false`; see [Archived visibility](#archived-visibility) |
| `bodyVersion` | positive integer | latest saved body; starts at 1; system-written; CLI [`get`](#kind-scoped-get--set) name is `version` |
| `sourceIdea` | string? | optional; names one Idea in the same Project this outline was planned from (see [Relationships](#relationships)) |
| `executionGate` | `"auto"` \| boolean? | absent until [conclude](#conclude) copies the Idea's value; the Overview property panel and kind [`set`](#kind-scoped-get--set) write it at any time; a control treats absent as `auto`; decompose and release read the stored value |
| `codeApprovalRequired` | boolean? | absent until conclude records the verdict or a human sets it; `true` when code approval is required; the Overview property panel and kind [`set`](#kind-scoped-get--set) write it at any time; `false` clears it; release reads it when it runs |
| `mergeBase` | string? | absent until conclude copies the Idea's branch; absent when the Idea has none |
| `mergePolicy` | `"merge"` \| `"pull-request"` \| `"manual"` \| `"fast-forward"`? | absent until conclude copies the Idea's policy; absent when the base is trunk |
| `outOfBand` | boolean? | absent until conclude copies the Idea's value (`false` when the Idea's default applies); the Overview property panel and kind [`set`](#kind-scoped-get--set) write it at any time; `true` means implemented outside the tracker |
| `concludedAt` | ISO string? | set by conclude; system-written; `issue outline get <id> concludedAt` prints it; unset until then |
| `placementChain` | object? | system-written while a per-root Update or Reconcile only chain is in progress; `{ root, action: "update" \| "reconcile", from?, version, step: "decomposer" \| "reconciler" \| "polish" }`; `version` is the outline `bodyVersion` when the chain started; patches are refused. An Effort stores the same object in `effort.json` (see **Effort placement** under [Outline channels](#outline-channels)) |

No assignee, needs-attention, stored status, worktree, or comments.
Attachments are limited to the [outline mockup](#outline-mockups) names. Not a
board child: `issue tree` does not render it; `issue list outline`
does. Deleting an outline removes its `versions/` snapshots with the directory.
Derived **`readyToDecompose`**, **`reconciliationNeeded`**, and **`placementLive`** on get / list (see [Derived state](#derived-state) and [Conclude](#conclude)).

Story — the Epic/Story/Task needs-attention common fields plus:

| field | type | notes |
| --- | --- | --- |
| `partOf` | string | the Epic id **or** Project id (required) |
| `branchName` | string? | set once the git branch is created; rename refused while stacked children exist |
| `worktreeSetupFailed` | boolean? | absent until set; true when the Project `setupCommand` last exited non-zero against this Story's worktree |
| `stackedOn` | string? | single fork-point Story id (must be in the same Epic, or same Project for project-level Stories); absent => root |
| `mergeBaseOverride` | string? | optional; meaningful on project-level root Stories only; set via imperative `mergeBase` (see [stacked-PR merge model](#the-stacked-pr-merge-model)) |
| `sourceIdea` | string? | optional; meaningful on project-level root Stories only; names one Idea in the same Project this Story was planned from (see [Relationships](#relationships)) |
| `sourceOutline` | `{ outline, version }`? | optional; outline id and one of its versions in the same Project (see [Relationships](#relationships)) |
| `coversOutlineVersion` | positive integer? | optional; in an Effort, the outline version this Story covers (see [Relationships](#relationships)) |
| `locked` | boolean? | absent until set (absent reads as unlocked); a locked Story takes no new Tasks — `issue story append` and `apply` refuse them, and placement puts that work in a new Story in the same work root; the Story Overview toggles it; `apply` preserves |
| `mergePolicy` | `"merge"` \| `"pull-request"` \| `"manual"` \| `"fast-forward"`? | optional stored override; effective value derived on get — this is what `finish-branch` reads (see [Project merge policy](#project-merge-policy)) |
| `prUrl` | string? | optional |
| `merged` | boolean | defaults `false` |
| `mergedAt` | ISO string? | absent until set; stamped when `merged` flips false→true (`issue merge`, local merge / fast-forward delivery, or `issue story set <id> merged true`) with the current time unless the caller supplies one; re-setting `merged` true on an already merged Story leaves it unchanged; readable via kind [`get`](#kind-scoped-get--set); not settable except on that flip; `apply` preserves |
| `needsRebase` | string? | optional; branch to rebase onto when a base advanced under this Story; set by the finisher Story's `merged` write (via finish-branch, `issue merge`, or any path that flips `merged` false→true) on started, not-yet-merged Stories whose derived `mergeBase` matches the advanced base (see [Project merge policy](#project-merge-policy)); clear with `--clear`; tree chip `needsRebase=<branch>` when set |
| `review` | `"passed"` \| `"failed"` \| `"awaiting-human"`? | absent until set; `passed` / `failed` are the spec-review verdict; `awaiting-human` pauses for a human (`request-human` sets it, `human-done` clears it) |
| `reviewedTasks` | string[] | Task ids the stored review covered; defaults `[]`; same array patch surface as Epic `blockedBy`; never rendered as a tree chip |
| `retro` | `"in-progress"` \| `"done"`? | absent until set; informational record that retro ran (`in-progress` while mining, `done` after terminal comment); no workflow branches on it |
| `labels` | string[]? | assignment ids from the containing Project catalog; unique, order preserved (see [Project labels](#project-labels)) |
| `workQueuedAt` | ISO string? | when this project-level Story joined its Project's queue; system writer; get only; `apply` preserves (see [Work queue](#work-queue)) |
| `workQueuePosition` | positive integer? | this project-level Story's place in its Project's queue; system writer; get only; `apply` preserves (see [Work queue](#work-queue)) |
| `workParkedAt` | ISO string? | set while this project-level Story is parked; system writer; get only; `apply` preserves (see [Work queue](#work-queue)) |
| `releasedAt` | ISO string? | when this project-level Story's plan was released; system writer; get only; `apply` preserves (see [Plan release](#plan-release)) |

Task — the Epic/Story/Task needs-attention common fields plus:

| field | type | notes |
| --- | --- | --- |
| `assignee` | string? | optional; in the work loop, overloaded as the implementor model family key (`composer`, `grok`, or `opus`) |
| `partOf` | string | the Story id (required) |
| `status` | `"todo"` \| `"in-progress"` \| `"done"` | defaults `todo`; the only stored status |
| `commits` | string[] | ordered oldest first; each element a full 40- or 64-character hex object name; defaults `[]`; set via `issue task set <taskId> commits '<json array>'` or appended with `issue task add-commit <taskId> <sha>` (refuses a sha already on that Task); presentation surfaces show the head (last element) |
| `noDiff` | boolean? | absent until set; signals no source-controlled implementor changes |
| `sourceIdea` | string? | optional; names one Idea in the same Project (see [Relationships](#relationships)) |
| `sourceOutline` | `{ outline, version }`? | optional; outline id and one of its versions in the same Project (see [Relationships](#relationships)) |
| `coversOutlineVersion` | positive integer? | optional; in an Effort, the outline version this Task covers (see [Relationships](#relationships)) |
| `appended` | boolean? | readable via kind [`get`](#kind-scoped-get--set); not settable — `issue story append` and `issue story update-from-merge-base` set it on created Tasks |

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
child of its `stackedOn` Story (which must be in the same container — Epic, or
Project for project-level Stories), so indentation mirrors the git stack depth.
A Story with no `stackedOn` is a *root* Story, rendered directly under its
Epic, or as a Project board child when `partOf` is the Project. Under a Story,
its own Tasks render first, then the Stories stacked on it. Story order is
therefore **pure stacked depth-first** over `stackedOn` alone; `blockedBy`
plays no part in it (it is an Epic-level edge, surfaced in the Epic's detail
panel and used only to gate the Epic's derived `blocked` state — not sibling
order). Within one nesting level, siblings are ordered strictly by stored
`order` (never `createdAt` or `id`). Root Stories under an Epic (or under a
Project) are traversed depth-first (each root immediately followed by what
stacks on it); siblings at every level sort by `order`. Epics, Ideas, root
project-level Stories, and Projects sort by `order` (Epics, Ideas, and root
project-level Stories share one Project-child sibling group). Duplicate `order`
within a sibling group is an integrity problem.

**Projects scope the view.** A Project is the top-level container: every Epic,
Idea, Outline, and project-level Story is `partOf` exactly one Project. The web UI lists
Projects in a sidebar; selecting one scopes the tree to that Project's subtree
(its board children — Epics, Ideas, and root project-level Stories — plus each
Epic's or project-level Story's descendants). Outlines are `partOf` the Project
and are not board children, so `issue tree` does not render them. Projects themselves are not
rendered as nodes inside the tree — they are the selectable root. Projects are
ordered by `order`.

**Stored `order`.** Every issue carries an integer `order` within its sibling
group. Authors never write it in an apply doc — `apply` infers it from array
position (and rejects an explicit `order` key). Imperative `add` appends
(`max + 1`); reparenting without an explicit `order` patch re-appends in the new
group. Tree emission is structural DFS (each level sorted by `order`), never by
`id` or `createdAt`.

<a id="archived-visibility"></a>

### Archived visibility

Epic / Idea / Story / Task / Outline carry a stored boolean `archived` (default / absent =
`false`). Projects are never archived. Setting `archived` true or false on a
node applies the same value to all descendants (cascade). Creating a child
under any archived ancestor starts the child `archived: true`. Archiving a
child while its parent stays unarchived remains allowed. Ideas and Outlines are leaves, so
archiving one has no descendants to cascade to. `issue tree` and
`issue list` omit archived rows by default; pass
`--show-archived` to include them. The web UI tree uses the same filter rule:
archived rows are hidden unless the client "Show archived" preference is on
(default off; fills the former Ready view-control slot next to search). Detail
header and tree-row hover expose Archive / Unarchive actions that PATCH
`archived` through the same cascade path as CLI `set`.

## `comments.jsonl` message shape

Each line of `comments.jsonl` is one JSON object — a comment
(`commentSchema` in `app/server/schemas/issue.ts`), a thread event, or a
comment edit. The log stays **append-only** — lines are never edited or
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
| `source` | object? | optional GitHub mirror provenance (see below) |

**Source (`source`).** Set on a comment mirrored from a GitHub pull request.
Members are `kind` `"github"`, `id` (the GitHub node id), and `url` (the
comment's page on GitHub). Append refuses a second comment with the same
`source.id` on the same issue. The server stamps that comment's `at` from
the GitHub comment's created time. A review summary uses its submitted time.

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

The sync pass writes these comments on each review that stores that pull
request. It does not write them on a Story. A review with no pull request is
left alone. One review's failure does not stop the others. A reply, a
question and its researcher, resolve, and dismiss are stored on the review
and are not posted to GitHub.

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

**Thread event (`type: "thread-event"`).** Records a change to a thread's
state. Thread events are recorded only on a review issue's log. Members:

| member | type | notes |
| --- | --- | --- |
| `threadId` | string | id of the thread **root** |
| `event` | `"resolved"` \| `"unresolved"` \| `"linked"` \| `"dismissed"` \| `"reopened"` \| `"converted"` \| `"included"` \| `"excluded"` \| `"researcher-session"` | `linked` carries `taskId`. `researcher-session` carries `conversationId`, and `recovered: true` when that session replaced an archived or unreadable conversation. `dismissed`, `reopened`, and `researcher-session` apply only to a question thread. `converted` is human-only and applies only to an open question thread; it turns that thread into a review thread without removing its comments. `included` and `excluded` record whether an open, unlinked review thread goes out with the next submission; the latest one wins, and the event carries no reply. With neither event, a root whose `source.kind` is `github` is not included and every other root is. Question, task-linked, and non-open threads refuse the event |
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
`agent`, `name` `Researcher`) is never editable. A comment with `source` is
never editable. Unconverted questions and unanchored notes are never
editable. A comment that is not on a review is not editable.

`PATCH /api/issues/:id/comments/:commentId` with `{ body }` appends one
comment-edit, stamps `role` `human`, and returns the updated message.
`issue comment <id> --edit <commentId> --body <text>` appends the same
record using `--role` and optional `--name`, and prints the comment id.
`--edit` is exclusive with anchor flags, `--reply-to`, and `--kind`, and
also with `--resolve`, `--link-task`, and `--include`. A non-editable comment is refused
with `cannot edit comment "<id>": <reason>`, where `<reason>` is
`submitted`, `linked`, `question`, `researcher reply`, `note`,
`resolved` (the thread is no longer open), or `github`. The HTTP status is `409`. An
unknown comment is `404`. The append changes `comments.jsonl`, so the
issues watcher publishes a comments-scope event.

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
`source.kind` is `github` and `true` for every other root. It is meaningful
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

<a id="outline-check"></a>

**Outline check.** A submission on a Story whose `sourceOutline` names an
outline records `outlineCheck` `{ outline, status: "checking" }`, and the
server starts a check session before any tasker: `startOutlinePlanningSession`
role `check` on that outline's `decomposition` channel, titled
`Check <outline title>`, on the source Idea's model or Grok. Its first prompt
names `_issue-tracker-outline-check.md` and states `Outline`, `Review`,
`Submission`, `Story`, and `Threads`. A new check session is refused while
the outline has a pending draft. An outline body save is refused while that
draft is open, and the error names the review stored on the draft. The planner amends the outline only for
threads that change what the outline states, and reports with
`issue review outline-check <verdict> <reviewId> <submissionId>`:

- `unchanged` moves `checking` to `settled` at the latest version. It is
  refused while a pending draft exists.
- `proposed` moves `checking` or `waiting` to `waiting` once the planner
  has written the pending draft. The planner then asks the outline gate in
  that session, always for the human. Amend revises the draft and asks
  again.
- `yes` saves the pending draft as the next version without starting
  reconciliation, and moves `waiting` to `settled` at that version with
  `amended: true`.
- `not-now` discards the pending draft and moves `waiting` to `settled` at
  the latest version.

`issue outline draft approve <outlineId>` and
`POST /api/issues/:id/outline-draft/approve` record `yes` for the review and
submission stored on the pending draft. `issue outline draft discard
<outlineId>` and `DELETE /api/issues/:id/outline-draft` record `not-now`.
Both go through the same verdict write as `issue review outline-check`.

When the check session's run ends with the check `settled`, the server
starts the tasker. Its prompt adds `Outline` and `Version` (the settled
version), and the tasker stamps each new Task's `sourceOutline` with them. A
run that ends while `waiting` holds for the human's answer. A run that ends
while `checking`, or ends other than `finished`, fails the submission with
that error. Retry resumes the recorded check conversation, or opens a new
check session when that conversation is archived. When an amended
submission becomes `done`, the server starts the reconciler on the outline's
`decomposition` channel at the settled version with `Story` set to the
review's Story and `Root` set to that Story's Epic, or to the Story itself
when it is project-level. The reconciler refreshes that Story's description,
stamps the Story and its open Tasks, and stamps the Epic when no other open
Story under it is behind. Plan polish does not run. The review's coordinator
continues when that run ends. A start failure is logged, leaves linked roots
`behind`, and the coordinator continues immediately. The review header shows `Checking outline` while checking, then
`Waiting on outline update` linking to the outline's Planning tab while
waiting, then the tasking label.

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
offers Resolve and Unresolve, shows a Task chip when linked, and counts
toward Submit when ready. The researcher is not resumed for that thread
again. Agents record `resolved` only through `issue comment --resolve`,
which requires a reply body. There is no CLI unresolve.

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
  state + all `problems`. Malformed dirs/files, malformed comment lines, and a
  surviving legacy `chat.jsonl` are collected into `problems`, never thrown.
- `read(id)` — returns one issue with its `description` and a content `version`.
- `create(input)` — generates the id/slug (with collision suffix) and
  timestamps, links `partOf`, and writes the dir + `issue.json` +
  `description.md`.
- `update(id, patch)` — **partial merge**, never a blind overwrite; bumps
  `updatedAt`. The mergeable fields are `title`, `assignee` (Task only),
  `needsAttention`/`attentionReason`, `archived` (Epic / Idea / Story / Task / Outline;
  cascades to
  descendants — see [Archived visibility](#archived-visibility)), `partOf`, the
  kind-specific fields (`blockedBy` for an Epic; `status`/`commits`/`noDiff`
  for a Task; `branchName`/`stackedOn`/`prUrl`/`merged`/
  `review` for a Story), `labels` (Project catalog; Epic / Idea / Story
  assignments — see [Project labels](#project-labels)), and `description`
  (written to `description.md`). Catalog remove/clear cascades strip matching
  assignment ids project-wide in the same write; catalog rename retargets
  matching assignments in that same write. Clearable fields are removed
  when patched to `null`. A patch that names a field not valid for the issue's
  kind is rejected.
- `remove(id)` — deletes the issue and its containment subtree, repairing every
  surviving reference into it (see [Deletion policy](#deletion-policy)). Exposed
  over HTTP as `DELETE /api/issues/:id` and via `issue <kind> delete`.
- `appendComment(id, CommentInput)` — appends one JSONL line to
  `comments.jsonl` with server-stamped `id` and `at` (`issue epic|idea|story|task|review comment`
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
  `threadId` that is not a thread root, an agent `unresolved`, an agent
  `resolved` without `body`, dismiss, reopen, or convert from a non-human,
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

### Cross-cutting guarantees

- **Validate-at-write.** `create`/`update` run the integrity checks against the
  *prospective* state and refuse any write that would introduce a `problem` — a
  bad or missing `partOf`/`stackedOn`/`blockedBy` referent, a referent of the
  wrong kind (a Task's `partOf` must be a Story, a Story's an Epic or a
  Project, an Epic's or Idea's a Project; a `stackedOn` must be a Story, a
  `blockedBy` entry an Epic), a `stackedOn` in a different container (Epic or
  Project), a `blockedBy` Epic in a different Project, a cycle-inducing
  `stackedOn`/`blockedBy`, or an Epic / Idea / Story `labels` id absent from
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
`partOf`/`stackedOn`/`blockedBy` and no new problem. `remove()` computes the
outcome with the pure, filesystem-free `planDeletion()`
(`app/server/services/deletion.ts`), validates the prospective surviving set,
and only then persists repairs and removes directories, so a deletion that could
not leave the graph valid is refused without side effects.

**Cascade by deleted kind (the `partOf` containment closure — the "delete
set"):**

- **Task** — removes only that Task (Tasks have no children).
- **Story** — removes the Story and every Task `partOf` it.
- **Idea** — removes only that Idea (Ideas have no children).
- **Outline** — removes only that Outline (Outlines have no children), including
  its `versions/` snapshots.
- **Epic** — removes the Epic, every Story `partOf` it, and every Task
  `partOf` those Stories (transitive). Does **not** remove project-level
  Stories (they are `partOf` the Project, not the Epic).
- **Project** — removes the Project and its entire subtree: every Epic, Idea,
  Outline, and project-level Story `partOf` it, every Story `partOf` those Epics, and
  every Task `partOf` those Stories (transitive). Deleting a Project therefore
  discards all of its work; the UI gates this behind a confirmation dialog that
  names the contained-issue count.

**Foreign-reference resolution.** After the delete set is computed, every
surviving issue (across all Projects, not just descendants) is scanned for edges
into it, and each edge type resolves deterministically:

| edge into delete set | resolution |
| --- | --- |
| `partOf` | Cannot survive — the referrer is itself contained, so it is already in the delete set. No repair needed. |
| `stackedOn` (a deleted Story; always same container) | **Splice**: repoint the surviving Story to the deleted story's own `stackedOn`, walking up until a surviving Story, or absent (forks the Project trunk) if none. The next read re-derives `mergeBase` from the new topology (see [stacked-PR merge model](#the-stacked-pr-merge-model)). Preserves the stack minus the removed node. |
| `blockedBy` (a deleted Epic; cross-Epic, same Project) | **Drop**: remove the deleted Epic id from the blocked Epic's list, with no inheritance. This is the case that matters for Epic deletion, since `blockedBy` is the only edge that crosses an Epic boundary. |
| `sourceIdea` (a deleted Idea; Epic, root Story, or Task, same Project) | **Drop**: clear the field, with no inheritance. |
| `sourceOutline` (a deleted Outline; Epic, Story, or Task) | **Drop**: clear the field, with no inheritance. |
| `stackedOn` → a deleted Task/Epic, or `blockedBy` → a deleted Story/Task | Impossible — `stackedOn` only ever references a Story, and `blockedBy` only ever references an Epic. |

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
capability. Unknown ids are refused. An Outline accepts only the
[outline mockup](#outline-mockups) names and refuses any other name. Issue
detail shows the attachments panel on every attachable kind except the
Outline.

**On-disk.** `issues/<id>/attachments/<basename>` — no manifest; metadata is
filename + size + mtime, with MIME inferred from the extension
(`application/octet-stream` when unknown).

**Limits.** Path-safety only: reject empty names, `.`, `..`, `/`, `\`, null
bytes, and any name that is not a plain basename. No extension allowlist.
**25 MiB** max per file (`MAX_ATTACHMENT_BYTES`).

**Unique names.** `putAttachment` stores under a collision-free basename: the
requested basename when free, otherwise `{stem}-{n}{ext}` with the smallest
`n ≥ 2` not already taken (stem + last extension). `putAttachment` never
overwrites an existing file. On an Outline, a taken name is refused with
`409` `conflict` instead, because a suffixed bundle name would read as another
direction. `replaceOutlineAttachment` creates or overwrites an outline
attachment at the exact basename.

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
section when the folder is non-empty. The Effort page and the work tree do
not show validation.

## Outline mockups

Accepted mockup directions stay runnable on their outline as replay bundles.
Services: `outline-attachments.ts` (names), `replay-bundle.ts` (bundle
layout), `outline-replay-tree.ts` (restore, pack, author run),
`outline-storybook.ts` (leases, binding, routing), and
`outline-captures.ts`. Agents drive them with `npm run outline-mockups --`
from `app/`; `--help` lists the commands.

**Names.** An Outline holds three attachment shapes: a live replay bundle
`mockup-<directionId>.tar.gz`, a hidden backup
`mockup-<directionId>.backup.tar.gz`, and a held capture
`mockup-<directionId>-<stateSlug>-<viewport>.png` (`viewport` is `phone` or
`desktop`). `<directionId>` is a slug. The accepted directions are the live
bundles; backups and captures are not directions.

**Bundle.** A gzip tar of one direction. Its root holds `harness.json`,
`package.json`, the Vite config file when `harness.json` names one (at its path
under the tree root), and that direction's story and support files. It has no
`node_modules` and no dot entries. The 25 MiB attachment limit applies.

**First save.** Creating an outline with a `sourceIdea` moves every live
bundle on that Idea onto the outline at the same name and removes it from the
Idea. Captures and other attachments stay on the Idea.

**Draft mockups.** Directions already on the outline are recorded once, on
the first pack while a draft is unpublished, as the ones that predated the
draft. Discarding the draft writes every backup back onto its live bundle
and deletes the backup. Publishing the draft keeps the rewritten live
bundles, deletes the backups, restores the replay tree from those packed
bundles, and captures phone and desktop PNGs of every packed direction
(`captureOutlineDirections` with `fromPack`). The PNGs are stored on the
outline as `mockup-<directionId>-<stateSlug>-<viewport>.png` and are not
directions. The restore drops a failed edit. Draft update and an
outline-check `yes` publish. Draft discard drops the draft.

**Replay tree.** One per outline at `outline-mockups/<outlineId>/tree/`, a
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
outline holds live bundles, including a direction accepted after the first
save, and `conversationId`'s planning scratch otherwise.
`dropOutlineDirection(outlineId, directionId)` removes the live bundle with
`removeOutlineAttachment` and deletes that direction's folder from the tree.
`harness.json`, `package.json`, and every other direction stay, so a running
Storybook updates in place. `acceptOutlineDirection(outlineId, directionId,
issueId)` saves that direction's bundle from the replay tree onto the outline
when the direction is already accepted or `issueId` is the outline, and onto
`issueId` when the direction is new. Archiving or
deleting the outline stops its Storybook and deletes
`outline-mockups/<outlineId>/`.

**Author run.** `noteAuthorRun` records `running`, `failed`, or `clean`; no
record reads `clean`. Restore is refused while `running` and leaves the run
`clean`. The mockup author's successful return calls `packOutlineTree` before
the author is idle, then the run reads `clean`. A return that stops without
a pack reads `failed`.

**Leases.** One loopback Storybook serves an outline. It runs while a lease is
held and stops on the last release. `acquireViewerLease` is the human session:
one per outline, held until released, and refused when no session is bound.
It returns the public `/mockups/<conversationId>/`. `acquireCaptureLease` is an
agent screenshot: it ends with its process and returns the loopback URL. A
start restores a `clean` tree that has bundles. A `running` or `failed` run
keeps the tree as it is, and only installs. A failed install or start leaves
the bundles and tree as they are and throws `MockupCommandFailure` with the
command and its output tail.

**Routing.** `bindMockupSession(outlineId, conversationId)` binds one
conversation to the outline; another binding is refused while Storybook is
live. The [planner handoff](#planner-handoff) binds the mockup-author
session it forks with `bindCreatedMockupSession`, which refuses before
creating the session. `/mockups/<conversationId>/` for a bound conversation proxies to the
outline's Storybook, or shows the stack-down page while it is stopped. An
unbound conversation keeps its planning scratch stack.

**Captures.** `captureOutlineDirections(outlineId, { fromPack })` captures
phone and desktop PNGs of every accepted direction under a capture lease and
returns `{ directionId, stateSlug, viewport, pngPath }[]`, each `pngPath`
named as a held capture under `outline-mockups/<outlineId>/captures/`.
`fromPack` restores the packed bundles first, dropping a failed edit. Without
it, a `failed` run is refused, the tree is left alone, and no PNG is written.
A run replaces the previous run's PNGs only when every capture succeeds.
Publishing an append draft uses `fromPack` and then stores each returned PNG
on the outline at that held-capture basename.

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

**Epic.** Epic change is not supported; open a Story or Task instead.

**HTTP** (thin adapter over `readIssueChange` / `readIssueChangeFile`):

| method | path | behavior |
| --- | --- | --- |
| `GET` | `/api/issues/:id/change` | loaded patch + stats, or empty / fault envelope |
| `GET` | `/api/issues/:id/change/file?sha=&path=` | file contents at an explicit recorded sha |

Per-file reads take an explicit `sha` query parameter (for anchors later);
Task file access is limited to the Task's recorded shas (head today).

## `apply` doc format

`apply` (`app/server/services/apply.ts`, schema in `apply-schema.ts`) is the
**declarative writer**: it reconciles a subtree from one nested YAML doc,
complementing the imperative one-shot verbs. The doc may be rooted at a Project,
an Epic, or a Story, so a single `apply` can own a whole project, one epic, or
one story's task list. Authoring guidance lives in
[issue-tracker-authoring](skills/issue-tracker-authoring/SKILL.md); this section
is the format + semantics reference.

### Shape

The most common doc describes one Project subtree. Every nest uses a single
key — `children:` — and every `children:` entry carries an explicit `kind`.
Root nodes omit `kind` (the form key `project` / `epic` / `story` implies it).
Allow-lists: Project → `epic | idea | story`; Epic → `story`; Story →
`task | story`. Under a Story, `kind: story` means a stacked Story (`stackedOn`
that Story, `partOf` the same container as the fork point — Epic or Project).

```yaml
project:
  id: my-product              # author-chosen kebab id (required on every node)
  title: My Product
  description: |              # optional inline block scalar -> description.md
    Overview prose.
  children:
    - kind: idea
      id: future-work
      title: Future work
      description: |
        Capture item — mined later into an Epic or Story.
    - kind: story
      id: solo-story           # project-level Story (partOf the Project)
      title: Solo Story
      description: |
        Single-unit plan — no Epic wrapper.
      children:
        - kind: task
          id: solo-task
          title: Solo task
    - kind: epic
      id: my-epic
      title: My Epic
      description: |
        # Background
        Current state and what is wrong.
        # Proposal
        The improvement, in one or a few sentences.
      blockedBy: [other-epic]  # other Epics (same Project) that must finish first
      children:
        - kind: story
          id: base-story       # root Story (no stackedOn) -> trunk or Epic mergeBaseOverride
          title: Base Story
          description: |
            This unit's full prose.
          children:
            - kind: task
              id: first-task
              title: First task
              description: |
                The outcome this commit lands, plus its seams and contracts.
            - kind: story      # stacked on base-story; partOf my-epic
              id: follow-up
              title: Follow-up
              children:
                - kind: task
                  id: follow-up-task
                  title: Follow-up task
```

- **`children:` + `kind` only.** `children:` is the only nest key. Every entry
  under it declares `kind`. Ideas are leaves (no nested `children`). Prefer an
  Epic when authoring stacks or sibling root Stories.
- **No dual-key / legacy keys.** Project `epics:` is **not** accepted — use
  `children:` with `kind: epic | idea | story` (refused with
  `project "epics:" is no longer accepted; use "children:" with kind: epic | idea | story`).
  Nested `stories:` / `tasks:` / `stacked:`, `branches` / `commits`, and a
  rooted `branch:` are also **not** accepted — there is no alias period.
  Legacy nest keys fail as ordinary strict unknown keys. Migrate apply docs to
  `children:` + `kind` and rooted `story:`; rooted `branch:` is refused with an
  explicit error (`"branch:" is no longer accepted; use "story:"`).
- **Inferred `partOf`.** Each node's containment is its enclosing container (a
  Task's Story; a Story's Epic, the work root for an effort-form doc, or the
  Project for a project-level Story; an Epic or Idea's Project). A stacked
  Story (`kind: story` under another Story) stays `partOf` that same container
  — not the fork-point Story. Never written in the doc.
- **Inferred `stackedOn`.** A Story nested under another Story's `children:`
  with `kind: story` forks from it; a Story directly under a Project or Epic
  `children:` list is a root / first-layer Story (derived `mergeBase` =
  `mergeBaseOverride` or Project `trunk` — see
  [stacked-PR merge model](#the-stacked-pr-merge-model)). Never written in the
  doc.
- **Order groups stay separate.** Under a Story, Task `order` and stacked-Story
  `order` renumber independently (YAML interleaving does not create one shared
  sequence). UI still shows tasks then stacked Stories.
- **Explicit `blockedBy`.** The one cross-reference authored by hand: on an
  **Epic** node, a list of other Epic ids (same Project) this Epic depends on.
  Uses the same kebab id rule as node ids. Omitting `blockedBy` on a restated
  Epic sets it to `[]` — the doc is the full desired state for that field, not
  a patch over on-disk edges. That is distinct from "unchanged nodes are
  untouched" (whole node already matches the doc) and from the story-rooted
  rule that preserves on-disk `stackedOn` when unrestated.
- **Inline descriptions.** Each node's optional `description` is a block scalar
  (`|`) written to that issue's `description.md`; omitting it on create seeds the
  default `# <title>`. This is what lets authors write Markdown without shell
  escaping.
- **Author-chosen ids** on every node (see the [id model](#on-disk-layout)):
  required, kebab, unique across the doc, slug-safe, title-independent.

### Rooted forms: epic and story scope

A project doc reconciles the whole project, so it prunes every Epic, Idea, and
project-level Story the doc omits from `children:`. Outlines are not apply
children; a plan doc leaves the catalog in place. To edit a single epic or
story without disturbing its siblings, root the doc at that node and name the
enclosing parents by **id** (a reference — never upserted, never pruned).
Epic- and story-rooted docs never include Ideas (or other Project board
siblings) in scope, so those forms leave them untouched:

```yaml
# Epic form: reconciles just my-epic within an existing project.
project: my-product        # existing project id (reference)
epic:
  id: my-epic
  title: My Epic
  blockedBy: [ ... ]       # other Epic ids (same Project) that must finish first
  children: [ ... ]        # kind: story entries; same nest shape as above
```

```yaml
# Story form (Epic child): reconciles just my-story + its tasks within an
# existing epic.
project: my-product        # existing project id (reference)
epic: my-epic              # existing epic id (reference)
story:
  id: my-story
  title: My Story
  children: [ ... ]        # kind: task only
```

```yaml
# Story form (project-level): omit `epic:` — Story's partOf is the Project.
project: my-product        # existing project id (reference)
story:
  id: solo-story
  title: Solo Story
  children: [ ... ]        # kind: task only
```

```yaml
# Effort form: reconciles one work root in an existing Effort.
project: my-product        # existing project id (reference)
effort: my-effort          # existing effort id (reference)
root:
  id: my-root              # created on first apply; id is the title
  children:                # kind: story, same nest as an Epic's children
    - kind: story
      id: base-story
      title: Base Story
      children:
        - kind: task
          id: first-task
          title: First task
        - kind: story      # stacked on base-story; partOf my-root
          id: follow-up
          title: Follow-up
```

- **Form by root key.** An object `project` is the project form; a string
  `project` + object `epic` is the epic form; string `project` + object `story`
  is the story form (optional string `epic` scopes the Story under that Epic;
  omit `epic` for a project-level Story); string `project` + string `effort` +
  object `root` is the effort form.
- **Effort form.** The Effort must already exist and belong to that Project. A
  missing Effort is refused, and the error names the doc shape
  (`project + effort + root`). The doc upserts that work root and its Stories
  and Tasks, and prunes omitted Stories and Tasks within the root. A new
  root's merge base and merge policy are the Effort's at mint time; an
  existing root keeps the settings it was minted with. Epic-form and
  project-story-form docs still apply.
- **Parents must exist.** The referenced parent(s) must already be on disk with
  the right kind and containment (the epic must be in the project; a
  pre-existing root node must already sit under the declared parent), else the
  doc is refused. A story form without `epic:` refuses when the Story's on-disk
  `partOf` is an Epic (use the epic-scoped form instead).
- **Story scope is story + tasks only.** Stacked Stories (`kind: story` under a
  Story) are `partOf` the *container* (Epic or Project), not the story, so they
  fall outside a story's subtree. A story-rooted doc may nest only `kind: task`
  children; `kind: story` there is refused. Stacked Stories stay in the parent
  Epic/Project apply scope.
- **Fork point preserved.** `stackedOn` is normally inferred from nesting, but a
  story-rooted doc has no parent nesting, so it **preserves the on-disk
  `stackedOn`** rather than clearing it — a story doc never moves the fork point.

### Semantics

- **Upsert.** A node whose id exists (within the declared root's subtree) is
  updated; a new id is created. Ids are matched, not titles, so retitling a node
  in the doc renames its `title` in place rather than creating a duplicate.
- **Prune by default.** Any issue in the declared root's on-disk subtree that
  the doc no longer lists is deleted. `apply` is therefore the full desired state
  of that root's subtree, not a patch. (An out-of-scope `blockedBy` edge into a
  pruned Epic is dropped, mirroring the [deletion policy](#deletion-policy).)
- **Atomic + validated.** The entire prospective set is run through
  `checkIntegrity` in one pass before any write; a doc that would introduce a
  problem (dangling/wrong-kind referent, cross-Epic `stackedOn`, cycle, duplicate
  or non-slug id, or an id that already exists outside the declared root's
  subtree) is refused with no on-disk change. Same validator, same guarantees as
  the imperative writer.
- **Idempotent.** Re-applying an unchanged doc rewrites nothing (unchanged nodes
  keep their `updatedAt`), so it is safe to re-`apply` an evolving plan. The one
  exception is **stale-key reconciliation:** if an on-disk `issue.json` carries a
  key the current schema no longer recognizes (e.g. a pre-migration story-level
  `blockedBy`, which `parseIssue` strips on read), a re-apply rewrites that file to
  tidy the stale key and counts it as `updated`. Since this is not a semantic
  change, the node keeps its existing `updatedAt`.

### Declarative/imperative field seam

`apply` owns only **plan shape + prose** and must **never** touch runtime state.
This is enforced in `buildIssue`, which reads the doc for its owned fields and
preserves everything else from the existing same-kind issue.

| field | writer |
| --- | --- |
| `title` | `apply` (from the doc) |
| `description` (`description.md`) | `apply` (from the doc) |
| `blockedBy` (Epic) | `apply` (from the Epic node; omit → `[]`) |
| `retro` (Epic) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `retro` (Story) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `workspace` (Project) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `setupCommand` (Project) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `mergePolicy` (Project) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `maxImplementingRuns` (Project) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves; defaults `1` |
| `autonomous` (Project) | imperative only (kind [`set`](#kind-scoped-get--set)); human writer; `apply` preserves |
| `workQueuedAt` (Epic / Story) | system writer; kind [`get`](#kind-scoped-get--set) only; `apply` preserves |
| `workQueuePosition` (Epic / Story) | system writer; kind [`get`](#kind-scoped-get--set) only; `apply` preserves |
| `workParkedAt` (Epic / Story) | system writer; kind [`get`](#kind-scoped-get--set) only; `apply` preserves |
| `releasedAt` (Epic / Story) | system writer (`issue release`); kind [`get`](#kind-scoped-get--set) only; `apply` preserves |
| `planQueuedAt` (Idea) | system writer; kind [`set`](#kind-scoped-get--set) accepts `--clear` only; `apply` preserves |
| `mergePolicy` (Epic / Story) | imperative only via `setRootMergeSettings` (kind [`set`](#kind-scoped-get--set) field `mergePolicy`, or PATCH); `inherit` / `--clear` / JSON `null` clears the override; `apply` preserves; effective value derived on get |
| `supportingDocs` (Project) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `runtime` (Project) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `secrets` (Project) | imperative only (kind [`set`](#kind-scoped-get--set)); stored outside the repo; `apply` never touches |
| `labels` (Project catalog) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `labels` (Epic / Idea / Story assignments) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `decompositionGate` (Idea) | imperative only (kind [`set`](#kind-scoped-get--set)); human writer; `apply` preserves |
| `executionGate` (Idea) | imperative only (kind [`set`](#kind-scoped-get--set)); human writer; `apply` preserves |
| `outOfBand` (Idea) | imperative only (kind [`set`](#kind-scoped-get--set)); human writer; `apply` preserves |
| `mergeBase` (Idea) | stored branch; kind [`set`](#kind-scoped-get--set), the planning tab (written when a session launches from that tab); `apply` preserves |
| `mergePolicy` (Idea) | imperative only (kind [`set`](#kind-scoped-get--set)); `--clear` / JSON `null` clears it; `apply` preserves |
| `codeApprovalRequired` (Idea) | imperative only (kind [`set`](#kind-scoped-get--set)); [conclude](#conclude) writer; `apply` preserves |
| `stakeholder` (Idea) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves |
| `kind` | explicit on every `children:` entry (allow-lists above); omitted on root nodes (form key implies kind) |
| `partOf`, `stackedOn` | inferred from nesting (a story-rooted doc has no nesting, so it preserves the on-disk `stackedOn`); runtime `partOf`/`stackedOn` edits use kind [`set`](#kind-scoped-get--set) |
| `id`, `createdAt` | set on create; `apply` preserves them, never rewrites |
| `status`, `commits`, `noDiff`, `sourceIdea`, `sourceOutline` (Task) | imperative only (kind [`set`](#kind-scoped-get--set) / `issue task add-commit` for `commits`); `apply` preserves; `apply` never reads `sourceIdea` or `sourceOutline` from YAML |
| `appended` (Task) | append path only (`issue story append`, `issue story update-from-merge-base`); readable via kind [`get`](#kind-scoped-get--set); not settable; `apply` preserves |
| `branchName`, `worktreePath`, `worktreeBlockedReason`, `worktreeSetupFailed`, `prUrl`, `merged`, `mergedAt`, `review`, `reviewedTasks`, `retro` (Story) | imperative only (kind [`set`](#kind-scoped-get--set)); `mergedAt` is system-written on the `merged` false→true flip (optional caller timestamp); `apply` preserves |
| `mergeBaseOverride` (Epic / Story) | imperative only via `setRootMergeSettings` (kind [`set`](#kind-scoped-get--set) field `mergeBase`, or PATCH); null / `""` / `--clear` clears it; `apply` preserves |
| `sourceIdea` (Epic / Story) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` preserves; `apply` never reads `sourceIdea` from YAML |
| `sourceOutline` (Epic / Story / Task) | imperative only (kind [`set`](#kind-scoped-get--set)); `apply` and `issue story append` preserve it; neither reads it from YAML |
| `coversOutlineVersion` (Story / Task) | effort-form `apply` and `issue story append` stamp it on Stories and Tasks they create in an Effort, at the Effort's latest outline version; otherwise imperative only (kind [`set`](#kind-scoped-get--set)); both preserve it; neither reads it from YAML |
| `locked` (Story) | imperative only (kind [`set`](#kind-scoped-get--set), Story Overview toggle); `apply` preserves; `apply` and `issue story append` refuse new Tasks under a locked Story |
| `sourceIdea` (Outline) | imperative only (kind [`set`](#kind-scoped-get--set), or `sourceIdea` on create); names the Idea planning produced this outline from |
| `executionGate` (Outline) | imperative only (kind [`set`](#kind-scoped-get--set)); human writer; conclude copies the Idea's value; `apply` preserves |
| `codeApprovalRequired` (Outline) | imperative only (kind [`set`](#kind-scoped-get--set)); human writer; conclude records the verdict; `apply` preserves |
| `outOfBand` (Outline) | imperative only (kind [`set`](#kind-scoped-get--set)); human writer; conclude copies the Idea's value; `apply` preserves |
| `mergeBase` (Story) | derived on get only — never stored; resolver layers `mergeBaseOverride` / `trunk` / stack topology (see [stacked-PR merge model](#the-stacked-pr-merge-model)) |
| `assignee` (Task) | imperative write (kind [`set`](#kind-scoped-get--set)); read via kind [`get`](#kind-scoped-get--set); `apply` preserves |
| `needsAttention`/`attentionReason` (Epic / Story / Task) | imperative write (kind [`set`](#kind-scoped-get--set); `attentionReason` only via `needsAttention` + `--reason`); read via kind [`get`](#kind-scoped-get--set); `apply` preserves |
| `comments.jsonl` | imperative only (`issue epic|story|task comment`); `apply` never reads or writes it |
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
- **`mergeSettingsLock`** — on Epic and project-level root Story derived
  payloads only. See [stacked-PR merge model](#the-stacked-pr-merge-model).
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
  with empty stdout when `branchName` is missing, derived `mergeBase` is
  missing, or the worktree cannot be read; it does not print a fallback ref.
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
  review, the Tasks linked from those threads, and Tasks the human
  appended, as the agent defines) is a reversal and appends no Task;
  every other diff finding is a gap and becomes a remediation Task. When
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
  parent's tip, so there is no merge gate). A root Story (no `stackedOn`) is
  never blocked by stacking.
- **Epic status** — `done` when it has Stories and all are `merged`;
  `in-progress` if any Story has started; else `todo`.
- **Epic `blocked`** — an Epic is `blocked` while any Epic in its `blockedBy` is
  not yet `done` (a blocker is `done` only when it has Stories and all are
  `merged` — so a blocker Epic with **zero Stories is never `done`**, and
  pointing `blockedBy` at an empty Epic blocks the dependent indefinitely).
  Epic `blocked` does **not** cascade onto descendant Stories'/Tasks' own
  `blocked` flags — `tree`/`list` still show per-node stacking/sibling blocking
  under a blocked Epic.
- **Story `worktree`** — checkout state for a Story: `path` (stored
  `worktreePath`, omitted when unset), `exists`, `uncommittedCount` (lines from
  `git status --porcelain` in the worktree, without `--ignored`), `dirty`
  (`uncommittedCount > 0`), `dirtyPaths` (one path per counted change,
  submodule paths expanded to their inner paths), `atRiskCommitCount` (commits
  on `branchName` reachable from neither the Project `trunk` nor the branch's
  upstream when one exists), `upstream` (abbrev `branch@{upstream}` when
  configured), `ahead` / `behind` (commits on the branch not on that upstream,
  or trunk when none is configured, and the reverse), `retained` (`exists`
  while the Story is merged or archived), `locked` (`git worktree list
  --porcelain` marks the stored path `locked`), `setupFailed` /
  `setupLogPath` / `setupOutput` (last setup attempt; output is the log text),
  and `blockedReason` (`worktreeBlockedReason`). Merge, archive, and delete
  each attempt safe worktree removal automatically (no `--discard`); an
  unsafe refusal is not an error, and a locked-worktree refusal is absorbed
  the same way. `retained` is how a leftover checkout
  is reported while the Story record still exists.
  Other removal failures still fail the caller. Counts are read through
  `app/server/services/git-read.ts` with the worktree as cwd, using
  non-blocking git. A Story with no `worktreePath`, or whose recorded
  directory is gone, derives as absent (`exists: false`, counts 0) rather
  than erroring. Served by `GET /api/projects/:projectId/worktrees` as
  `{ worktrees: { [storyId]: state } }` and by `issue story get <storyId>
  worktree`. Concurrent requests for one Project share one in-flight
  computation; the next request after it settles reads git again. Not
  attached by `list()` or the pure `derive()` pass.
- **Idea status** — ranked highest first: `planning` when a planning-session
  run is live; `outlined` when an outline in the same Project stores
  `sourceIdea` pointing at the Idea; `planned` when an Epic or root
  project-level Story in the same Project stores `sourceIdea` pointing at the
  Idea and no such outline exists; `awaiting-direction` when a session ran and
  stopped without a plan output; `captured` when no planning session has run.
  Computed by `planningStatusById()` (I/O over planning sessions and live-run
  markers) and merged into `derived` by `list()` — not by the pure `derive()`
  pass.
- **Idea `planRoots`** — the ids of Epics, root project-level Stories, and
  Stories holding Tasks whose stored `sourceIdea` equals the Idea's id, sorted
  by ascending `order` (deduplicated by Story id); `[]` when none. Computed by
  `derive()` for every Idea.
- **Idea `generatedOutlines`** — the ids of Outlines in the same Project whose
  stored `sourceIdea` equals the Idea's id, sorted by ascending `order` then id;
  archived Outlines stay listed; `[]` when none. Computed by `derive()` for
  every Idea.
- **Outline `readyToDecompose`** — `true` when the outline stores `concludedAt`,
  stored `outOfBand` is not true, no decomposition session on the outline has
  a live run, and either no root Epic or project-level Story in the pass
  stores `sourceOutline` for this outline, or every such root is merged or
  archived and `bodyVersion` is greater than every such root's stamp. A Story
  is merged when stored `merged` is true or derived `storyStatus` is `merged`.
  An Epic is merged when derived `epicStatus` is `done`. An archived root is
  closed either way. Otherwise `false`. `derive()` computes the stored half
  for every Outline. `list()` clears it while a decomposition run is live.
  `issue outline get <id> readyToDecompose` prints `true` or `false`. See
  [Conclude](#conclude).
- **Outline `reconciliationNeeded`** — `true` when any open linked root has
  derived `behind`; otherwise `false`. An open linked root is the set
  `issue outline open-roots` lists.
  `behind` stays derived from that root's `sourceOutline`. Computed by
  `derive()`. `issue outline get <id> reconciliationNeeded` prints `true`
  or `false`. See [Conclude](#conclude).
- **Outline `placementLive`** — `true` while the outline stores
  `placementChain`, or while a decomposer session on the outline has a live
  run; otherwise `false`. `derive()` computes the chain half for every
  Outline. `list()` sets the live-run half. `issue outline get <id>
  placementLive` prints `true` or `false`. See [Outline channels](#outline-channels).
- **Epic / root Story `planNotFinal`** — `true` when the issue stores
  `sourceIdea`, the referenced Idea is present in the pass's issue set, and the
  issue stores no `releasedAt`; otherwise `false` (including when `sourceIdea`
  is absent or names an Idea missing from the set). Computed by `derive()` for
  every Epic and root project-level Story. Readiness surfaces exclude roots
  while `planNotFinal` is `true`; `issue release <rootId>` is what clears it.
- **Epic / Story / Task `behind`** — `true` when the issue stores
  `sourceOutline`, that outline is in the pass's issue set, the stamped
  `version` is lower than the outline's `bodyVersion`, and the item is
  unmerged. A Story is unmerged when stored `merged` is false. A Task is
  unmerged unless its Story's stored `merged` is true. An Epic is unmerged
  when derived `epicStatus` is not `done` (no Stories, or at least one Story
  not merged). Otherwise `false`, including a missing outline, a stamp on the
  latest version, and merged work whose stamp is older. Computed by `derive()`
  for every Epic, Story, and Task. `issue view` prints `behind: true` when it
  holds; the tree chip is `behind`.
- **problems** — the integrity checks `derive()` runs over the parsed issues:
  dependency cycles over `stackedOn`/`blockedBy`; dangling
  `partOf`/`stackedOn`/`blockedBy`/`sourceOutline` ids; a `sourceOutline` whose
  version is past that outline's latest `bodyVersion`, or whose outline is in
  a different Project; a Story whose `stackedOn` entry is not a
  Story, or an Epic whose `blockedBy` entry is not an Epic; a Story whose
  `stackedOn` is in a different container (Epic or Project), or an Epic whose
  `blockedBy` names an Epic in a different Project (`stackedOn` stays within one
  container; `blockedBy` stays within one Project); a Task whose `partOf` is not
  a Story; a Story whose `partOf` is not an Epic or a Project; an Idea whose
  `partOf` is not a Project; and an Epic whose `partOf` is not a Project. These
  are only the *derive-time* problems; the
  `problems` array returned by `list()` also includes the *read-time* problems
  raised while loading files (malformed or missing `issue.json`, an id that
  disagrees with its directory name, malformed `comments.jsonl` lines, and a
  surviving legacy `chat.jsonl` — see the
  [writer contract](#writer-contract) and [glossary](#derived-terms)).

## Agent model resolution

**Canonical rule.** Subagent model resolution — frontmatter `model:` vs
spawn-time selection, ID forms, and how to verify the effective model — is
defined in the Project **`codingStandards`** supporting doc, section **Subagent
model resolution** under **Skills and Subagents** (see [Project supporting
docs](#project-supporting-docs)). That text is the standing rule; this SPEC does
not restate it. **Read**
`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-consult-supporting-doc.md`
with key `codingStandards`.

**`agents/` layout.**

- A file under `agents/` with YAML frontmatter is a **Task-spawnable
  subagent** — the kind coordinators spawn via Task / `subagent_type`.
- A file whose basename starts with `_` and has **no** YAML frontmatter is a
  **shared include**: not spawnable on its own. Spawnable agents **Read** it
  from disk by absolute path; a markdown link alone is not enough.

**Cross-cutting `_issue-tracker-*` includes.** Shared contract files under
`agents/` (basename `_issue-tracker-*.md`, no frontmatter) are loaded by
absolute-path **Read**. Among them, `_issue-tracker-ikigai.md` carries the
universal framing for pipeline agents. Every spawnable role and every
coordinator skill (`issue-tracker-work`, `issue-tracker-plan`,
`issue-tracker-auto-plan`, `issue-tracker-plan-polish`, `issue-tracker-retro`,
`issue-tracker-mockup`, `issue-tracker-project-docs`) **Read**s it. The coding standard that
sanctions this prose lives in a Project attachment outside version control;
this SPEC entry is where the invariant is durable.

**Per-role craft line.** What the include cannot say is what a particular role
is good at, so each role carries one line naming the craft it is trusted with,
sitting with its role intro. A role that exists as several model-pinned
wrappers carries the line once in its shared body
(`_issue-tracker-implementor.md`, `_issue-tracker-planner.md`) and not in the
wrappers. Like the include, the line never modulates scope, effort, or
thoroughness.

## Design rationale

**Directory-per-issue is the source of truth (no database).** Issues are plain
files an agent, a human, or git can read and diff. There is no schema migration,
no server required to inspect state, and the on-disk tree *is* the data model.
`description.md`, `comments.jsonl`, and `attachments/` are discovered by convention
from the id (no path fields in `issue.json`), so metadata cannot point at a
missing file. Markdown links into `attachments/` are a separate convention and
may dangle — see [Attachments](#attachments).

<a id="parent-prose-must-not-restate-descendant-lists"></a>

**The plan lives distributed across tiers.** The Epic replaces a giant
plan/spec only when the plan's shape, seams, dependencies, and contracts are
captured in the tree per
`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-plan-body.md`:
`# Background` and `# Proposal` on every work root, Epic contracts as concrete
shape (names, fields, behavior) when more than one child Story builds against
them, standalone unit prose in each Story, and each Task's outcome, seams, and
contracts (that include's compression target).
Companion material belongs **with
the issue that uses it** — inlined in `description.md` or attached beside it
(link rules in [Attachments](#attachments)). Verbatim copy into the Epic with
empty children is not sufficient — distribution and a completeness pass are
what make the tracker a standalone basis for a future implementor. A parent's
`description.md` MUST NOT enumerate or restate the specific work its children
individually cover. Parent prose carries scope, approach, and context; the
*enumeration of units* is the child list itself
(Project → its Epics, Ideas, and project-level Stories; Epic → its Stories;
Story → its Tasks) — not a mirrored per-child checklist in the parent. Children
get pruned or reshaped during plan cleanup, so a parent that mirrors them
drifts into orphan claims.

**A validated service layer is the only writer.** The CLI (for agents) and the
HTTP routes (for the UI) are thin adapters over `services/issues.ts` (and
`services/attachments.ts` for attachment bytes). Every write goes through the
same validation, partial-merge, and serialization, so an issue cannot be left
in a broken state regardless of who wrote it. Integrity is enforced at the
source rather than trusted at each call site.

**Derived, not stored.** Anything that can be computed from the whole set —
Story/Epic status, `blocked`, `mergeBase` — is computed by the pure `derive()`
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
