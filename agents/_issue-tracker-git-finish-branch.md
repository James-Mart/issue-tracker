# Git — Finish Branch

Not a spawnable agent (no frontmatter). Loaded only when Mode is
`finish-branch`. Used by `issue-tracker-git`.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-git-finish-branch.md`

`mergePolicy` selects what finish-branch does with the Story's recorded
commits, including every remote effect — merge and fast-forward always target
derived `mergeBase` using the stored `branchName`. Apply the Story's effective
merge policy (`issue story get <storyId> mergePolicy`), per **SPEC § Project
merge policy** (the authoritative contract — semantics, idempotency, and
recovery live there). This section is only the concrete steps.

Run the one block for the effective policy:

- **manual** — if `issue story get <storyId> prDescription` stdout is
  non-empty, leave it as stored and run no `git`. Otherwise, with the summary
  `Workspace:` path (the Story worktree) as cwd:
  1. Read the subjects of the Story's local commits:
     `git log --reverse --format=%s <mergeBaseRef>..<branchName>`.
  2. Write one or two sentences that say what the change is and why it is
     needed, from the Story's `title` and `description` and those subjects.
     When the description is empty and the subjects do not help, one
     sentence from the title is enough.
  3. Pass the sentences on stdin to
     `issue story set <storyId> prDescription --file -`.

  The Story's commits stay local; a human pushes `<branchName>` and opens
  and merges the PR later.
- **merge** / **fast-forward** — if `issue story get <storyId> merged`
  stdout is exactly `true`, run no `git`; do not re-merge or re-push the
  base. Otherwise, with the Project workspace
  (`issue project get <projectId> workspace`, the checkout that stays on
  trunk) as cwd:
  1. Land the Story on the base:
     - **merge** — `git merge --no-ff <branchName>`. On a conflict, **Read**
       `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-git-escalation.md`
       and follow it, then stop.
     - **fast-forward** — `git merge --ff-only <branchName>`. When the base
       advanced so a fast-forward is not possible, leave the base untouched,
       `issue story set <storyId> needsAttention true --reason "base
       <mergeBase> advanced; fast-forward not possible, rebase needed"`, and
       stop.
  2. `git push origin <mergeBase>`. On rejection, **Read**
     `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-git-escalation.md`
     and follow it, then stop.
  3. `issue story set <storyId> merged true`.

Then stop (success). Do not start Tasks, finish other Stories, or spawn agents.
