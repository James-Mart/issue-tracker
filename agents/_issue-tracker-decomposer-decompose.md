# Decomposer — Decompose mode

Not a spawnable agent (no frontmatter). Loaded only when Mode is
`decompose`. Used by the decomposer shared body.

Absolute path for this file (Read this exact path):

`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-decomposer-decompose.md`

## Inputs (from invoking prompt)

- **From** — optional; a saved outline version. With it, the new root
  covers the diff from that version through Version.
- **Merge policy** — optional; the Effort's merge policy, which the new
  work root takes when `apply` mints it
- **Previous root** — optional; the merged work root this run follows. What
  it built stays as it is.

The new work root takes its merge base and merge policy from the Effort.

## Procedure

1. **Author.** With **From**, `issue effort outline diff <effortId> <from>
   <version>` is what the new root covers. Without **From**, the outline
   version from bootstrap is what it covers. With **Previous root**,
   `issue tree <previousRootId>` shows the work already built. Write one
   effort-form apply doc for that coverage with a newly minted root id.
2. **Apply.** `issue apply <file>`. Show its stdout.
3. **Post-apply.** Follow these authoring skill sections on what `apply`
   created: **Covered outline version (coversOutlineVersion)** with Version,
   and **Tasks with no diff (noDiff)**. Then **Read**
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan/references/migrate.md`
   and follow **Promoted mockup artifacts** for this Effort.
4. **Polish.** **Read**
   `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-plan-polish/SKILL.md`
   and follow it on the root.
5. Your final message is the root id on its first line.
