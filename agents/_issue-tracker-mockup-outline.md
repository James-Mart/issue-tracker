# Mockup Effort id

Not a spawnable agent (no frontmatter). Cross-cutting skill/agent-facing
note. Callers **Read** this file from disk — a markdown link alone is not
enough.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-mockup-outline.md`

`<effortId>` is **Issue id** when `issue summary <issueId>` prints an
`Effort:` line for it. For a Story, it is `issue root get <rootId> effort`,
where `<rootId>` is `issue story get <issueId> partOf`. Otherwise it is
unknown.
