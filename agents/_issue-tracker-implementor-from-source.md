# Implementor — Implementing from a source

Not a spawnable agent (no frontmatter). Loaded only when bootstrap
`issue summary` prints a `Source:` line under the work root. Used by the
implementor implement mode include.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-implementor-from-source.md`

1. **Locate the source.** Take `<sourceRootId>` from the id token on the
   summary's `Source:` line and run `issue tree <sourceRootId>`. When the
   summary prints a `Copied from:` line under the Story, its id token names
   the matching source Story.
2. **Read source diffs.** For each relevant source Story, read `mergeBaseRef`
   with `issue story get <sourceStoryId> mergeBaseRef` and `branchName` with
   `issue story get <sourceStoryId> branchName`, then inspect
   `git diff <mergeBaseRef>...<branchName>` in the workspace.
3. **Rework onto this Task.** Treat the source's code as prior art on this
   work root's history, which may already have diverged from the source:
   - Deliver only what this Task's `description.md` specifies, carrying no
     excess from other Stories or Tasks.
   - Add code the source never had when this Task's shape calls for it: a
     partial change landing before the rest, or a temporary implementation a
     later Story replaces.
