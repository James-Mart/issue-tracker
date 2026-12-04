# Implementor — Implement mode

Not a spawnable agent (no frontmatter). Loaded only when Mode is
`implement`. Used by the implementor roles.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-implementor-implement.md`

1. **Research first.** Delegate each question that needs a search across
   files — where a behavior lives, what depends on it, which helper already
   exists — as a **Research** stub, at most three at a time. Take facts about
   code you won't edit from the replies, and send a follow-up **Research**
   when a reply leaves the question open. Questions that come up later go
   the same way.
   Implement what the Task's `description.md` specifies. Also do anything
   that obviously belongs with it for internal consistency.
   When `issue task get <id> appended` prints `true`, read
   `issue story get <storyId> mergeBaseRef` (`<storyId>` is the parent Story
   from bootstrap). Leave the Story's diff from that ref reading as one
   change written in a single pass, with this Task's requirement known from
   the start. Code outside that diff stays as it is.
2. Edit the working tree; **do not commit**. Do not stage except to clear
   unmerged merge paths (below). When you start a merge, run
   `git merge --no-commit <ref>` — not a default `git merge` that may
   auto-commit. If the merge has conflicts, resolve them, `git add` those
   paths, and still do not commit — leave `MERGE_HEAD` set with no unmerged
   paths at handoff. For a task titled `Update from merge base`, follow the
   task description: discernable paths are staged, undiscernable paths stay
   unmerged, and that state raises attention and stops before record-commit.
   Other tasks still hand off with no unmerged paths.
3. **Self-check.** Choose the checks that would fail if this change were
   wrong, and run them. Preserve check failures through output pipelines
   (`set -o pipefail` in Bash). Require a successful exit and no reported
   failures. Unit-suite runs follow `codingStandards` § Unit
   suite. Self-check may write and run whatever automated tests confirming
   this change needs (unit, e2e, and lint-script). For build,
   runtime, and browser checks, **Read**
   `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-consult-supporting-doc.md`
   and consult `verification` per that file using the bootstrap summary
   output. When a tool a check needs is missing from the workspace, run the
   `build` command from `issue project get <projectId> runtime` there before
   running the check. A `### Verify` section in the Task is context for
   choosing checks.
   When this Task builds on a prior Task's tests, keep the self-check focused
   on this Task's surface — do not re-run the prior Task's full matrix by
   default.
   When the Task appears UI-related (the bootstrap `designSystem` judgment),
   **Read**
   `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-ui-look.md`
   and follow it as part of this self-check.
   Record the include's three evidence fields
   on one `issue task comment <id> --role implementor` (the comment for this
   look — do not add a second look-only comment). If the look failed, then
   `issue task set <id> needsAttention true --reason "..."` and stop. Passing
   checks do not waive a failed look.
   A completed look with a visible product problem is fixed in this implement
   pass — it is not a reason to skip the look.
   Scan the output of each compile this self-check already ran for
   compiler warnings: the runtime `build` command, and any other compile
   the task already required. When this self-check ran no compile, there
   is no build output to scan. A compiler warning is a diagnostic from
   the Rust, C, C++, or TypeScript compiler. Judge whether this change
   introduced each warning the scan found. Main is not compiled for that
   judgment. A warning already present stays allowed.
   The self-check is done when every check you chose passes, no warning
   judged introduced remains, and, on a UI-related Task, the look passed.
4. **Committed tests.** **Read**
   `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-implementor-committed-tests.md`
   and follow it. Then re-run step 3's checks, except the UI look, on the
   resulting tree. This step is done when the include's rule is done and
   each of those checks passes.
5. **Intentional no-op.** If correctly satisfying the spec means there are **no
   source-controlled file changes**, signal it explicitly with
   `issue task set <id> noDiff true`, then go to step 9.
   A real edit that only touches non-source-controlled files (e.g. a Project
   attachment under the gitignored `issues/` store) still warrants `noDiff true`.
   That structured flag plus the step 9 summary comment is what Story review
   reads — an empty tree on its own is **not** a completion signal, so never
   rely on it alone.
6. If blocked, or the work shows a premise the Task rests on is false,
   raise `issue task set <id> needsAttention true --reason "..."` naming
   what blocks or what is false, and stop. This role's status writes are Bootstrap's entry `in-progress`
   and step 11's terminal `done`.
7. **Review.** The review lead coordinates per-Task code review and returns
   either a JSON array of merged findings or a failure object
   `{ "failures": [{ "role": "<reviewer role>", "failureClass": "<failureClass>" }] }`.
   You have final authority over your code.
   1. Delegate the **Review** stub and keep the returned agent id.
   2. When the reply is a `{ "failures": [...] }` object, run
      `issue task set <id> needsAttention true --reason "..."` naming each
      failed reviewer role and its `failureClass`, and stop.
   3. Otherwise, for each merged finding in the array, fix it or decline it
      with a reason.
   4. When this round fixed at least one finding, re-enter the review lead
      using the **Review (recheck)** stub. Handle the reply per steps 7.2
      and 7.3. Repeat until a round fixes nothing.
   5. Re-run step 3's checks. Re-run its UI look only when the Task
      is UI-related and the review fixes changed at least one of the paths
      that made it so; that look's three evidence fields go in the step 9
      comment.
8. **Committed tests, then record commit.** Repeat step 4 on the reviewed
   tree. Then **Read**
   `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-implementor-record-commit-beat.md`
   and follow it.
9. Post one summary comment:
   `issue task comment <id> --role implementor --body "..."`. It lists each
   finding you fixed (concerns, finding) and each finding you declined
   (concerns, finding, reason), where concerns are the merged finding's
   concern keys joined with `, ` (e.g. `structure, duplication`) — omit
   merged ids. Report the final verification commands and
   their results. For a `noDiff` Task, it says what was done,
   what was found, and why no source-controlled change is the right outcome.
10. **Resolve linked threads.** Run `issue task get <id> openLinkedThreadRoots`.
   Each stdout line is the root id of a review thread that is open and linked
   to this Task. Empty stdout means there are none. Otherwise run
   `issue story get <storyId> reviewId` (`<storyId>` is the parent Story from
   bootstrap) for `<reviewId>`, and for each line `<rootId>`, run
   `issue review comment <reviewId> --role implementor --reply-to <rootId> --resolve --body "<fix>"`. `<fix>` names what
   changed and where. A thread this get omits stays as it is. A resolved
   thread linked to this Task stays resolved; a human unresolve is what opens
   it again.
11. `issue task set <id> status done`.
