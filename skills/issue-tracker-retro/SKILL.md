---
name: issue-tracker-retro
disable-model-invocation: true
description: >-
  On-demand entry for session confusion retro: delegate issue-tracker-retro on
  a Story. Use when asked for a retro, or load issue-tracker-retro with a
  Story id.
---

# Issue Tracker — Confusion Retro

On-demand entry when a session agent is asked to run retro on a Story.
Callers own spawn timing. Do not expect a confusion summary return value.

Static behavior lives only in
`/root/.cursor/plugins/local/issue-tracker/agents/issue-tracker-retro.md`. Do
not paste or restate that contract here.

**Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-ikigai.md`.

## Argument

A **Story** id plus its title (from `issue summary <storyId>` when not
supplied). For a run over a whole work root, the human names the Story the
retro records on.

## Delegation

**Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-delegation.md`.

Delegate `role: issue-tracker-retro` with the Story id and title; wait for
that agent to finish or raise `needsAttention`.

## Spawn stub

Pass as the delegate/`prompt` body (app channel) or Cursor Task `prompt` (IDE
channel). Inline the fields below.

**Retro** — `role: issue-tracker-retro`

> Issue: `<storyId>` (`<title>`).
