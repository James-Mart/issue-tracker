# Delegation

Not a spawnable agent (no frontmatter). Cross-cutting skill-facing
delegation vocabulary. Callers **Read** this file from disk — a markdown
link alone is not enough.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-delegation.md`

## Channel detection

Before delegating, call `GetMcpTools` for the `custom-user-tools` server and
look for the `delegate` tool. Present means the **app channel**; absent means
the **IDE channel** (Cursor Task). Detection is that probe and nothing else —
no environment variable, no flag passed in the prompt, and no inferring the
host from surrounding context.

## App channel

Use `CallMcpTool` against server `custom-user-tools`:

- **`delegate`** — spawn or resume a nested agent. Arguments: `role`
  (spawnable `agents/<role>.md` name), `prompt`, optional `resumeId`
  (existing nested agent id to re-enter), and optional `issueId` (tracker
  issue this run is being spawned for). The app selects the model from the
  role's frontmatter pin, except that `issue-tracker-implementor` spawned for
  a Task runs on that Task's resolved model and `issue-tracker-planner`
  spawned for an Effort runs on that Effort's resolved model; do not pass a
  model. Returns
  `ok: true` with `agentId` and `reply` on success; `ok: false` with
  `failureClass`, `isRetryable`, `message`, and `agentId` (omitted on
  `model-unavailable`, when no nested agent starts) on a runtime
  failure. Caller errors still throw. On `failureClass`: `auth` — retryable; re-issue the
  delegation once; a second `auth` failure is escalated per judgment;
  `cancelled` — report the
  decision, do not retry; `host-process-died` — the host died before the run
  finished; whether the lost work still matters is the caller's decision;
  `model-unavailable` — not retryable; no nested agent started; raise
  `needsAttention` on your issue with `message` as the reason and stop;
  `stalled-before-first-token` — retryable; re-issue the delegation;
  `transport-exhausted` — the upstream already exhausted ten
  streaming attempts, so an immediate re-issue is unlikely to help; whether to
  try at all is the caller's judgment rather than something the runtime
  settles; `agent-failed` — the nested agent's conclusion; retry or escalate
  per judgment.

  Roles marked `worktree: exclusive` (implementors, git) hold their Story's
  worktree for the whole run and require a Task or Story `issueId`. While
  one holds it, `delegate` throws for another exclusive role on that worktree
  unless the caller is nested under the holder (an implementor's own git
  agent). On that throw, wait for the running delegation, then retry.
  Exclusive roles on different worktrees, and all other roles, run in
  parallel.
- **`delegations`** — return `{ root: { agentId }, delegations: [...] }`
  where `root.agentId` is this conversation's session root agent and
  `delegations` lists nested delegations most-recent-first (use when
  looking up a `resumeId`). Each entry carries `delegationId`, `agentId`,
  `role`, `model`, and `at`; `parentDelegationId` when another delegation
  spawned the run; and `end` (`status`, `endedAt`, and `failureClass` when
  the run failed) once the run has finished — omit `end` while this process
  is still running the delegation. When the conversation is unknown or has no
  root agent yet, `delegations` is empty and `root` is omitted.

## IDE channel

Spawn and resume via Cursor Task (`subagent_type`, `prompt`, `model`, resume).
Each named model is the pin its target agent carries. Pass it as Cursor Task
`model` when that slug is among those your Task tool advertises; when it is
not, pass no model at all — the pin travels with the agent definition and the
host applies it. Never substitute a different slug, and do not treat an
unavailable slug as a refusal (or as grounds for `needsAttention`).

## Missing spawn surface

When the IDE channel applies and the Cursor Task tool is also unavailable, do
not improvise a blanket inline run. Per beat:

- **Research** and **plan-polish checks** — absorb inline.
