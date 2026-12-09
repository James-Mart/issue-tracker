# Decomposer — Decompose mode

Not a spawnable agent (no frontmatter). Loaded only when Mode is
`decompose`. Used by the decomposer shared body.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-decomposer-decompose.md`

## Inputs (from invoking prompt)

- **Root** — the empty work root this run shapes and fills. The tracker
  created it with the Effort's merge base and merge policy.
- **Shape gate** — `on` or `off`
- **Slot** — the proposal slot this run saves to
- **From** — optional; a saved outline version. With it, the root covers
  the diff from that version through Version.
- **Previous root** — optional; the merged work root this run follows. What
  it built stays as it is.

## Procedure

1. **Shape.** With **From**, `issue effort outline diff <effortId> <from>
   <version>` is what the root covers. Without **From**, the outline version
   from bootstrap is what it covers. With **Previous root**,
   `issue tree <previousRootId>` shows the work already built. Write one
   proposal doc for that coverage: `root: <rootId>` and `children:`, the
   root's Stories flat in stack order, each
   `{ kind: story, id, title, description, stackedOn }` with `stackedOn`
   only on a stacked Story, and no Tasks. The doc names no other work root.
2. **Save.** `issue root proposal set <rootId> --slot <slot> --file <file>
   --shape-gate <gate>`. Show its stdout.
   - Gate `off`: the save created the Stories. Go on to step 3 in this run.
   - Gate `on`: the save stored the proposal for the human. End your turn
     with the root id on the first line of your final message. A later turn
     that asks to change the shape repeats steps 1 and 2. The fill turn sent
     at Approve states the root id, which Approve may have changed, and
     continues at step 3 on that root.
3. **Fill.** For each Story the save or Approve created, write one
   story-form apply doc holding that Story's Tasks and run
   `issue story append <storyId> <file>`. Show each command's stdout.
4. **Post-fill.** Follow these authoring skill sections on the Stories and
   Tasks this run created: **Covered outline version (coversOutlineVersion)**
   with Version, and **Tasks with no diff (noDiff)**. Then **Read**
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan/references/migrate.md`
   and follow **Promoted mockup artifacts** for this Effort.
5. **Polish.** **Read**
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan-polish/SKILL.md`
   and
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan-polish/references/aggregate-apply-summary.md`
   and follow them on the root.
6. Your final message is the root id on its first line.
