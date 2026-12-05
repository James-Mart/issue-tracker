# Decomposer — Update mode

Not a spawnable agent (no frontmatter). Loaded only when Mode is
`update`. Used by the decomposer shared body.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-decomposer-update.md`

## Inputs (from invoking prompt)

- **Root** — the open work root that receives the new work
- **Shape gate** — `on` or `off`
- **Slot** — the proposal slot this run saves to

## Procedure

Every existing Story description stays as it is.

1. **Read.** `issue tree <rootId>`, then `issue view <id>` on every Story
   and Task the tree lists. For each of those issues,
   `issue get <id> coversOutlineVersion` prints `<s>`; an issue it prints
   nothing for has absorbed no version, and its part is the whole outline at
   Version.
   `issue effort outline diff <effortId> <s> <version>` is the part of the
   outline that issue has not absorbed; run it once per distinct `<s>`. An
   issue stamped at Version already covers its part of the diff.
2. **Shape.** Decide where each change in the diff that no issue covers
   belongs: Tasks for an existing open Story, or a new Story. A Story whose
   `issue story get <id> locked` prints `true` receives no Tasks; its work
   goes in a new Story in the same root. A change step 4 archives as
   unstarted gets its replacement here when the diff changes that scope
   rather than removing it.
   - No new Story: go on to step 3 in this run.
   - New Stories: write one proposal doc holding only them:
     `root: <rootId>` and `children:`, the new Stories flat in stack order,
     each `{ kind: story, id, title, description, stackedOn }`, with
     `stackedOn` naming the Story it follows when it is stacked, which may
     be an existing Story of the root, and no Tasks. Save it with
     `issue root proposal set <rootId> --slot <slot> --file <file>
     --shape-gate <gate>` and show its stdout.
     - Gate `off`: the save created the Stories. Go on to step 3 in this
       run.
     - Gate `on`: the save stored the proposal for the human. End your
       turn with the root id on the first line of your final message. A
       later turn that asks to change the shape repeats this step. The fill
       turn sent at Approve continues at step 3.
3. **Fill.** Write one story-form apply doc per receiving Story, holding
   the Tasks step 2 placed there, and run
   `issue story append <storyId> <file>`. The receiving Stories are the
   Stories the save or Approve created and the existing open Stories that
   receive Tasks. Show each command's stdout. Then follow the authoring
   skill **Tasks with no diff (noDiff)** on the created Tasks.
4. **Obsolete work.** For each open issue whose scope the diff removes or
   changes (a Task whose `status` is not `done`, or a Story whose `merged`
   is `false`):
   - **Unstarted** — a Task whose `status` is `todo`, or a Story whose
     `issue story get <id> branchName` prints nothing:
     `issue <kind> set <id> archived true`.
   - **In progress** — every other such Task or Story:
     `issue <kind> set <id> needsAttention true --reason "<reason>"`, where
     `<reason>` names the outline version and the removed or changed `##`
     section, e.g. `outline v5 removes ## Migration`.
5. **Captures.** When the save or Approve created a Story, **Read**
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan/references/migrate.md`
   and follow **Promoted mockup artifacts** for this Effort, attaching
   only to the Stories the save or Approve created.
6. **Stamps.** Follow **Decomposer update** in the authoring skill section
   **Covered outline version (coversOutlineVersion)** with Version.
7. Your final message lists each issue this run created, archived, or
   flagged, one `<created|archived|flagged> <id>` line each, or `none`.
