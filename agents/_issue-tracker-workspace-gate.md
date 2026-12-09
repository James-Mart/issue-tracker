# Workspace gate

Parameter: summary output already in context (do not re-fetch solely for
this gate).

1. Take `<projectId>` from the id token on `Project: <projectId> — <title>`.
2. If `Workspace:` / `workspace:` is absent, **stop and hand back to the user**
   to set it (`issue project set <projectId> workspace <path>`). Per SPEC §
   Project workspace: unset → escalate, never fall back.
