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
   goes in a new Story in the same root. A change to the scope of an open
   Task is step 4's. A change to, or removal of, what a `done` Task built
   is a new Task in that Task's Story, unless step 5 archives that Story.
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
4. **Changed work.** For each Task whose `status` is not `done` and whose
   scope the diff changes, rewrite it in place to match Version:
   `issue task set <id> title <title>` and
   `issue task set <id> description --file <path>`. Then clear its scores:
   `issue task set <id> judgment --clear` and
   `issue task set <id> verificationDifficulty --clear`.
5. **Removed work.** For scope the diff removes:
   - An unmerged Story whose whole scope is removed, with no Story that
     has a `branchName` stacked on it: set each Story stacked on it to
     follow the Story it followed,
     `issue story set <child> stackedOn <parent>`, or
     `issue story set <child> stackedOn --clear` when it followed none.
     Then `issue story set <id> archived true`.
   - A `todo` Task in a Story that stays:
     `issue task set <id> archived true`.
   - An `in-progress` Task in a Story that stays: rewrite it as step 4
     does. Its description asks for a working tree that holds none of the
     removed scope.
6. **Flags.** For each open Task or Story whose `needsAttention` is `true`
   and whose reason Version answers:
   `issue <kind> set <id> needsAttention false`.
7. **Captures.** When the save or Approve created a Story, **Read**
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan/references/migrate.md`
   and follow **Promoted mockup artifacts** for this Effort, attaching
   only to the Stories the save or Approve created.
8. **Stamps.** Follow **Decomposer update** in the authoring skill section
   **Covered outline version (coversOutlineVersion)** with Version.
9. Your final message lists each issue this run created, rewrote,
   archived, or unflagged, one `<created|rewrote|archived|unflagged> <id>`
   line each, or `none`.
