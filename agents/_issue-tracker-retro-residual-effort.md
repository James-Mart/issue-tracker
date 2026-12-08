# Retro — Residual Effort

Not a spawnable agent (no frontmatter). Loaded only on the gaps-remain path.
Used by `issue-tracker-retro`.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-retro-residual-effort.md`

Each remaining gap is already judged in **## Flow**: matching an open Effort,
matching an archived Effort, or unmatched. Evidence for any path is the
upstream-cause diagnosis — what the agent read, what it did, and where it
went wrong — plus transcript paths, agent ids, CoT/behavioral citations,
Source run `[<title>](issue:<sourceStoryId>)` + conversation id `<parentId>`.

## Matches an open Effort

Write that gap's evidence to a temp file named `evidence-<sourceStoryId>.md`,
then:

```bash
issue effort idea attach <matchedEffortId> <path>
```

That gap gets no new Effort.

## Matches an archived Effort

The earlier fix did not hold. Treat the gap as unmatched. The new Effort's
idea text says it recurs after `issue:<archivedEffortId>`.

## Unmatched

Fold every unmatched gap, including each archived match, into one Effort.
When every gap matched an open Effort, this section creates nothing.

1. Write the idea text to a temp file: a concise plain-language statement of
   the problem and its observed impact on the run. For a gap that matched an
   archived Effort, it says it recurs after `issue:<archivedEffortId>`. Then,
   with a short human-readable confusion headline (not `retro-…` id noise):

```bash
issue effort add --in issue-tracker --title "<headline>" --idea-file <path-to-idea.md> --stakeholder cursor-grok-4.7
```

   Capture the printed Effort id as `<effortId>`.

2. Write a temp file basename `evidence.md`, then:

```bash
issue effort idea attach <effortId> <path-to-evidence.md>
```

3. Label with `meta-confusion`, an id already in the Project catalog:

```bash
issue effort set <effortId> labels --add meta-confusion
```
