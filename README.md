# issue-tracker

A local Cursor plugin: a dark shadcn/ui web app plus a CLI over a file-backed,
hierarchical work tracker (**Project > Effort > work root > Story > Task**) that maps
directly onto git stacked PRs. A directory per issue on disk is the source of
truth; all writes funnel through one validated service layer so issues cannot be
misconfigured. The server never writes to git — agents record git facts
(`branchName`, `prUrl`, `commits`, `merged`) through the CLI — and shells out
to git only for read-only history inspection via `app/server/services/git-read.ts`.

It replaces the giant "plan" doc: an agent authors a spec into a
Project > Effort > work root > Story > Task tree, then works the tree — updating state and
conversing per issue — while a human watches live in the browser. A **Project**
is the top-level container that groups related Efforts; the web UI's sidebar
selects one Project and scopes the tree and Ready view to it.

## Layout

- `app/` — Vite + React frontend (default `:8060`, override `VITE_DEV_PORT`),
  Express + WebSocket backend (default `:8061`, override `PORT`), and
  a CLI (`app/cli.ts`, exposed as the `issue` bin via `app/bin/issue.mjs`).
  - `app/server/schemas.ts` — the kind-discriminated zod schema (single source
    of truth for validation).
  - `app/server/services/issues.ts` — the service layer: the only sanctioned
    writer of `issues/`.
  - `app/server/services/derive.ts` — pure derived state (status, ready/blocked,
    base, ready set, problems).
  - `app/server/routes/` — thin HTTP adapters over the service layer.
  - `app/src/features/issues/` — the React UI (tree / ready / detail, git-stack
    panel, chat, live WebSocket updates).
- `issues/` — one directory per issue; the on-disk source of truth.
- `skills/issue-tracker/SKILL.md` — launch the issue-tracker web UI for the
  file-backed Project > Effort > work root > Story > Task work tracker.
- `skills/issue-tracker-authoring/SKILL.md` — author an issue-tracker plan tree
  compressed to shape, seams, dependencies, and contracts as one nested YAML
  doc and `apply` it, or append Tasks to an existing Story (git PR stacks,
  work root/Story/Task grain, turning a plan into tracked issues).
- `SPEC.md` — the canonical glossary + design rationale, referenced by both
  skills.

## Run

```bash
cd app && npm install && npm run dev
```

First `npm install` also downloads the local speech-to-text model weights
(~460 MB compressed, ~631 MB extracted) into `app/.asr-models/` (CC-BY-4.0;
ignored by git). If that step was skipped, the first capability check starts
the same download and the mic enables when the weights land. Set
`ISSUE_TRACKER_SKIP_ASR_MODEL_SETUP=1` to skip that download, or
`ISSUE_TRACKER_ASR_MODEL_DIR` to store the weights elsewhere.

- Frontend (Vite): http://localhost:8060 by default (`VITE_DEV_PORT` overrides)
- Backend (Express API + WebSocket): http://localhost:8061 by default (`PORT` overrides)
- Vite proxies `/api` to `VITE_API_PROXY_TARGET` (default
  `http://localhost:8061`). With `strictPort: true`, a busy Vite port fails
  instead of walking to the next port.

Other scripts: `npm test` (static lints — client import boundary, agent spawn
pins, CLI instruction forms and entrypoint, transport connection boundary, file
length — then typecheck, then Vitest) and `npm test -- <path...>` (that Vitest
file only) —
either run is one process killed at three minutes, exiting `124`, and that
exit raises attention — and
`npm run build` (build the client into
`dist/`). `npm start` and `npm run preview` run the Express server, but it only
serves the built client when `NODE_ENV=production` **and** `dist/` exists;
otherwise it runs API-only on `:8061` (use `npm run dev` for the full UI, or
`npm run build && NODE_ENV=production npm start` to serve the built client). Run
the CLI as `issue <command>` after one-time setup in [SPEC.md § CLI
invariants](./SPEC.md#cli-invariants) (`npm link` in this plugin's `app/`
directory).

### Agent verification stack

Agents verify server/UI changes on their own stack rather than restarting the
one you are using. In agents-chat, call the custom tools `agent_stack_start`
(with required `{ issueId }`: the issue whose nearest worktree-capable ancestor,
itself included when it has the capability, has the live worktree to boot) and `agent_stack_stop` (session-scoped; no conversation-id
argument). `agent_stack_redeploy` takes no arguments: it runs the live stack's
Project `redeploy` phase in that stack's worktree with the stack environment,
then re-runs `readiness`, and returns each phase's exit status and output tail.
It refuses when the conversation has no live stack. When `redeploy` is empty,
it runs nothing and reports that the runtime hot-reloads.
From a shell:

```bash
cd app && npm run agent-stack -- start <conversationId> <issueId>
cd app && npm run agent-stack -- stop <conversationId>
```

`start` boots the Project's runtime declaration in that worktree, on
ports chosen free at start time. A declaration that lacks `start` or `baseUrl`
is refused. It records the worktree, ports, and pids at
`conversations/<conversationId>/agent-stack/state.json`, indexes the Cursor
session under `conversations/agent-stack-cursor-index/` for the kill-guard, and
prints the env contract callers use — `AGENT_STACK_PORT`,
`AGENT_STACK_AUX_PORT`, `AGENT_STACK_DATA_DIR`, and `AGENT_STACK_BASE_URL`.
Starting again reuses the live stack only when the recorded worktree matches.
`stop` frees the ports, removes the data directory, and clears state plus the
cursor index; child output stays in `start.log` next to the state file.

UI screenshot capture runs from this harness plugin's `app/` with
`AGENT_STACK_BASE_URL` exported — the summary Workspace checkout is the server,
not the capture script's cwd.

### Cursor commit attribution hook

Run once per machine from the **primary** checkout's `app/` (not a feature
worktree):

```bash
cd app && npm run install-hooks
```

This writes (or updates) `~/.cursor/hooks.json` with `hooks.preToolUse` entries
pointing at that checkout's `app/hooks/strip-cursor-attribution.mjs` and
`app/hooks/port-kill-guard.mjs`. Cursor runs those commands before every Shell
tool call on this machine (any workspace). The attribution hook strips Cursor's
`Co-authored-by: Cursor <cursoragent@cursor.com>` trailer from `git commit`
commands and the trailing `Made with [Cursor](https://cursor.com)` footer from
agent `gh pr create` `--body` / HEREDOC bodies so agent-driven commits and PRs
stay clean. The kill-guard refuses kill-shaped commands aimed at ports this
conversation does not currently own and redirects the agent to
`agent_stack_start`. Server boot does not check Shell hook registration; SDK
sessions in the app use the host shell executor instead. Re-run from the
primary checkout after moving it; the command is idempotent and preserves
unrelated hooks. Feature worktrees do not need a separate install.

## How the pieces fit

The **service layer** (`services/issues.ts`) is the only writer of `issues/`. It
validates every write against the whole issue set (refusing dangling/wrong-kind/
cyclic references), applies partial-merge updates, serializes writes, and never
stores derived state.

Three thin adapters sit over it:

- **CLI** (`app/cli.ts`) — the interface agents use to author and work the stack.
  Per-issue comments live in `comments.jsonl` (append-only; see
  [SPEC § `comments.jsonl` message shape](./SPEC.md#commentsjsonl-message-shape)).
  `issue comment <id> --role … --body …` appends a message and prints its
  server-stamped `id`; optional `--reply-to` posts a one-level reply, and
  optional anchor flags (`--path`, `--side`, `--line`, `--commit`, optional
  `--start-line`) bind a root comment to a diff line at a commit sha.
  There is no CLI resolve or unresolve: only a human resolves a review
  thread, and GitHub alone resolves an anchored thread that lives on the
  pull request.
  `issue view <id> --comments` prints the log with threads grouped (replies
  indented) and anchors rendered inline. On a Story or review it also prints
  `--- threads ---`, one line per thread root: `{rootId} open|resolved`, plus
  ` linked={taskId}` when that thread is linked to a Task.
  `issue task get <taskId> openLinkedThreadRoots` prints one root id per line
  for threads on its Story's review that are open and linked to that Task, and
  prints nothing when there are none. `issue story get <storyId> reviewId`
  prints the Story's review id.
- **HTTP API** (`routes/issues.ts`) — `GET /api/issues` (issues + derived +
  ready + problems), `GET /api/issues/:id`, `GET /api/issues/:id/comments`,
  `POST /api/issues`, `PATCH /api/issues/:id`, `DELETE /api/issues/:id`,
  `POST /api/issues/:id/comments`,
  `POST /api/issues/:reviewId/threads/:threadId/events` — what the UI calls.
- **WebSocket** (`/api/ws`) — one multiplexed connection per tab; the `issues`
  and `discriminator` topics carry chokidar watcher frames so the UI updates
  live, and `conversation:<id>` carries conversation deltas.

The **UI** reads through TanStack Query and mutates through the HTTP API; the
WebSocket patches the cache so on-disk changes (from the CLI or by hand) appear
without a refresh.

## Learn more

- [SPEC.md](./SPEC.md) — glossary (Kinds, relationships, fan-in, derived
  state) and design rationale. Read this before changing tracker code.
- [skills/issue-tracker/SKILL.md](./skills/issue-tracker/SKILL.md) — launch the
  issue-tracker web UI for the file-backed Project > Effort > work root > Story > Task work
  tracker.
- [skills/issue-tracker-authoring/SKILL.md](./skills/issue-tracker-authoring/SKILL.md)
  — author a standalone issue-tracker plan tree as one nested YAML doc and
  `apply` it, or append Tasks to an existing Story (git PR stacks,
  work root/Story/Task grain, turning a plan into tracked issues).
