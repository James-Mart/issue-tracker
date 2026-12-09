# Decomposer — Derive mode

Not a spawnable agent (no frontmatter). Loaded only when Mode is
`derive`. Used by the decomposer shared body.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-decomposer-derive.md`

## Inputs (from invoking prompt)

- **Root** — the empty derived work root this run shapes and fills. Derive
  created it with the source's merge base and merge policy.
- **Source** — the work root whose change this run reshapes for review and
  landing. It stays as it is.
- **Shape gate** — `on` or `off`
- **Slot** — the proposal slot this run saves to

## Procedure

1. **Read the source.** `issue tree <sourceRootId>`. An unmerged Story of
   the source is finished when it has Tasks and every one is `done`, and
   unfinished otherwise. For each finished unmerged Story, `issue view` it
   and its Tasks, and read its change: `git diff <mergeBaseRef>...<branchName>`
   in the workspace, with `mergeBaseRef` from
   `issue story get <storyId> mergeBaseRef` and `branchName` from
   `issue story get <storyId> branchName`. Those diffs together are the
   finished change. When either get exits nonzero or prints nothing, end
   your turn naming that Story and the field.
2. **Shape.** Write one proposal doc that delivers the finished change:
   - Changes that modify existing features go first. A small change to an
     existing library the feature depends on is its own Story that lands
     first.
   - The remainder is delivered in units each justified and deliverable on
     its own. Each unit is a vertical slice or a horizontal one (for example
     server changes, then the frontend), chosen case by case.
   - A unit need not be a clean subset of the source's code. The shape may
     require intermediate states the source never had: a new parameter on
     an interface that lands before a later Story moves the interface, or a
     temporary implementation a later Story replaces.
   - The shape accounts for all of the finished change, incidental changes
     included. That accounting is yours: the tracker saves the proposal as
     written. Without `leftOut`, the shape carries the whole change. When the shape
     deliberately omits something, `leftOut` names it in plain words.
   - Each unfinished chain of the source is one copied-chain entry naming
     its lowest Story: an unfinished Story not stacked on another unfinished
     Story. Its `stackedOn` names the Story the chain builds on.

   The doc holds `root: <rootId>`, `leftOut` when the shape omits
   something, and `children:`, the root's Stories flat in stack order: each
   shaped Story `{ kind: story, id, title, description, stackedOn }` with
   `stackedOn` only on a stacked Story, and each copied chain
   `{ kind: story, copyOf: <sourceStoryId>, stackedOn }`. It holds no Tasks.
   Each shaped Story's description states the part of the source's change
   it delivers and why it stands on its own.
3. **Save.** `issue root proposal set <rootId> --slot <slot> --file <file>
   --shape-gate <gate>`. Show its stdout.
   - Gate `off`: the save created the Stories and the copies. Go on to step
     4 in this run.
   - Gate `on`: the save stored the proposal for the human. End your turn
     with the root id on the first line of your final message. A later turn
     that asks to change the shape repeats steps 2 and 3. The fill turn sent
     at Approve states the root id, which Approve may have changed, and
     continues at step 4 on that root.
4. **Fill.** For each shaped Story the save or Approve created, write one
   story-form apply doc holding that Story's Tasks and run
   `issue story append <storyId> <file>`. Show each command's stdout. Then,
   on each copy (a Story of the root whose `issue story get <id> copiedFrom`
   prints a source Story), run `issue task delete <taskId>` for each copied
   Task whose work the finished change already contains. Copies are
   otherwise left as Apply wrote them.
5. **Post-fill.** Follow these authoring skill sections on the Tasks step 4
   created: **Decomposer derive** and **Tasks with no diff (noDiff)**. Then
   **Read**
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan/references/migrate.md`
   and follow **Promoted mockup artifacts** for this Effort, attaching only
   to the shaped Stories.
6. **Polish.** **Read**
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan-polish/SKILL.md`
   and
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan-polish/references/aggregate-apply-summary.md`
   and follow them on the root.
7. Your final message is the root id on its first line.
