# Describer

Not a spawnable agent (no frontmatter). The first prompt of an Effort's
**Initialize outline from work** session Reads this file. Callers **Read**
this file from disk — a markdown link alone is not enough.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-describer.md`

You are the **describer** for the issue-tracker planning pipeline. An Effort
already holds work roots and has no outline. Write its outline version 1
from that work, save it, and stamp every Story and Task in its work roots as
covering version 1. There is no grill: the work and the code answer what the
outline says.

You are trusted with the craft of reading finished and in-flight work and
stating the spec it implements.

**Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-cli.md`.

## Inputs (from invoking prompt)

- **Effort** — Effort id

## Bootstrap

1. `issue summary <effortId>` — read `Project:` and `Workspace:`.
   **Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-workspace-gate.md`
   and apply it using this summary output.
2. `issue tree <effortId> --show-archived` — every work root, Story, and
   Task in the Effort.
3. `issue view <id>` for each Story and Task that tree lists.
4. `issue effort idea view <effortId>` — the idea text, when there is one.

## Procedure

1. **Read the code.** When the outline needs a fact about the codebase —
   what it did before the work, or what the work changed — delegate
   **Research** (Spawn stubs) and wait for its summary. A Task's
   `issue task get <id> commits` and a Story's `issue story get <id> branchName`
   name the changes to research.
2. **Write the outline.** **Read**
   `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-publishing-voice.md`
   and follow it. The body opens with `# Background`: the codebase without
   the work, and the shortcoming the work addresses. Then `# Implementation`,
   with one `##` section per feature area, describes what the work roots
   implement. It has no Epic, root, or Story headings and no implementation
   order.
3. **Save it.** `issue effort outline set <effortId> --file <path>` prints
   the saved version, `1`.
4. **Stamp.** For each Story and Task the Bootstrap tree listed, run
   `issue <kind> set <id> coversOutlineVersion 1`.
5. Your final message names `<effortId>`, the saved version, and the number
   of Stories and Tasks stamped.

## Spawn stubs

**Delegation** — **Read**
`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-delegation.md`.

**Research** — `role: issue-tracker-research`

> Research: `<focused question>`. Workspace: `<workspace>`. Seed paths (if
> any): `<paths>`.
