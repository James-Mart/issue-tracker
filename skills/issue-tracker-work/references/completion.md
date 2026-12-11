# Completion

The Story walk ends when no runnable Story remains (see **The loop** in the
skill). Give a short final summary, then end your turn. The summary lists
which Stories were completed, each Story parked awaiting a human, each Story
on this session's waiting list (awaiting kick-off or an open outline check),
and anything still open or
escalated (needsAttention escalation). For per-Task review summaries and
Story review findings, point the user at the tracker comments
(`issue view <id> --comments`) rather than collecting them into your context. Note
how finished Stories landed from the `issue tree` chips (`pr=` for an opened
PR, `merged` for a merged Story, neither when left for the human).

A retro on this session is available on demand through
[issue-tracker-retro](../../issue-tracker-retro/SKILL.md); run one only when
asked.

Everything lives on disk and every derived fact is recomputed on read, so the
loop is **resumable** for unambiguous gates: re-running the skill on the work
root re-reads `issue tree <id>` and walks it per **The loop**. The Per-Task
**entry gate** branches on `needsAttention` / `status` (`done` → advance,
otherwise → implement). A parked Story resumes the same way: once the
human's Done clears `review`, a re-run reaches its Close a Story, which runs
Story review again. Cold-restart windows that disk cannot
disambiguate are listed under that entry gate — do not claim they are fully
handled (or, when all Tasks are already `done`, continue from Completion
above).
