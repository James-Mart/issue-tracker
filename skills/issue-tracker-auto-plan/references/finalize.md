# Finalize

Write the running draft accumulated during the relay loop (Flow step 3) to a
temp file `decision-summary.md` — one entry per decision (decision,
chosen answer, rationale; the distilled audit trail, **not** the raw
back-and-forth transcript). Run this once the relay loop ends.

Write a **single** combined audit trail onto the Bootstrap `<issueId>`, the
Effort, which stays unarchived.

1. **Decision-summary report.** An Effort has no attachments, so post the
   report as a comment:

   ```bash
   issue comment <issueId> --role stakeholder --body "$(cat <path-to-decision-summary.md>)"
   ```

2. **Standout-decisions comment.** Flag any standout / uncertain decisions for
   the human to double-check (empty of standouts → say so briefly):

   ```bash
   issue comment <issueId> --role stakeholder --body "<body>"
   ```

### Report to the invoking user

On success, print the full `decision-summary.md` body to the invoking user —
not only where it was posted — so they can review each decision and iterate
immediately. Also report the planner's final message as the relay loop
classifies it, and that the decision-summary report and standout-decisions
comment landed on the Effort. A **Concluded** Effort stays unarchived; the
planner's session stays in the Outline stage's Conversations.
