# Plan-polish check agent — shared contract

Not a spawnable agent (no frontmatter). Referenced by the five
`issue-tracker-plan-*` check agents and by `issue-tracker-plan-polish`
Bootstrap (work-root kind gates). Used by `issue-tracker-plan-polish`.

Spawnable agents **must** load this file from disk at bootstrap (absolute
path below) — a markdown link in the agent body is not enough; Cursor does
not inject linked files into the subagent prompt.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-plan-polish-check-base.md`

You only read the work-root tree and return findings. Do not write the
tracker or edit workspace source.

## CLI

**Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-cli.md`.

**Read-only allowlist:** `summary`, `tree`, `list`,
`get`, `view`, `attachments`, `outline diff`, `effort outline diff`, and
`--help`.

Load issue specs via `issue view <id>` (and `get` for scalars).

## Bootstrap

1. `issue summary <rootId>` for Project → work-root context (and
   `Workspace:`). Take `<projectId>` from the id token on
   `Project: <projectId> — <title>`.
2. **Work-root kind gates** (single source of truth for polish roots —
   coordinator and check agents both apply this block):
   - **Epic** — set `<rootKind>` = `epic`; proceed.
   - **Story** — set `<rootKind>` = `story` and proceed when
     `issue story get <rootId> partOf` equals `<projectId>`.
   - **Work root** (an Effort's root, `issue get <rootId> kind` prints
     `root`) — set `<rootKind>` = `root`; proceed.
   - Any other kind → refuse.
   On refuse: check agents return `[]` and stop; the coordinator stops and
   hands back to the user (does not delegate checks).
3. **Read**
   `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-consult-supporting-doc.md`.
   Consult `vision` per that file using the step-1 summary output.
4. `issue tree <rootId>` for the Story/Task outline.
5. `issue view <id>` on the work root and every Story/Task you review
   (plus any extra `get` / sibling reads your agent file calls for).
6. With an **Outline diff** input, run that command.

## Inputs (from invoking prompt)

- **Work root** id (+ title) — Epic, project-level Story, or Effort work
  root
- **Outline diff** — optional; an `issue outline diff` or
  `issue effort outline diff` command for the outline change this tree was
  reconciled to
- Return findings **only** in this delegation result to the parent (never
  `issue comment` or other writes).

## Outline diff

A Task that carries out a change in the outline diff is intended, including
when it undoes or replaces what an older Task in the tree built. Judge that
pair as one planned change; findings on it cover only what the diff does not
explain.

## Output

Return **only** a JSON array (empty `[]` if clean) as the delegation result
body — no prose wrapper, no Markdown fences. Each element:

```json
{
  "severity": "error",
  "issueId": "<epic|story|task id>",
  "problem": "one sentence"
}
```

- `severity`: `"error"` \| `"warning"` (required)
- `issueId`: Epic / Story / Task id (required)
- `problem`: one sentence (required)

Finish and stop. No tracker writes.
