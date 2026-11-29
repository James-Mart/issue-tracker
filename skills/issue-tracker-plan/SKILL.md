---
name: issue-tracker-plan
disable-model-invocation: true
description: Grill an Effort's idea, or a follow-up brief on an Effort, and save the Effort's outline.
---

# Issue Tracker — Plan (grill → outline)

Turn an Effort's idea into its outline. You grill the user, check which
affected screens get a mockup round, run those rounds, save the outline, and
conclude. Conclude records the code-gate verdict and starts a decomposer when
the gates say so; the Effort stays unarchived. A follow-up brief on an Effort
is a new planning session: it grills from the brief, saves later versions, and
does not conclude. A later message in either session answers a context
question from the current version, or saves a revision as the next version
without starting reconciliation. A stop before the outline is saved leaves
its current version unchanged. Do not implement product code; this skill only
authors the plan artifact.

A retro on the planning session is available on demand through
[issue-tracker-retro](../issue-tracker-retro/SKILL.md); run one only when
asked.

**Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-cli.md`.

**Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-ikigai.md`.

## Argument

An **Effort** id (`<effortId>`).

If none is given:

1. **Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-resolve-project.md`
   and follow it. Never bare `issue list`.
2. Run `issue tree <projectId>`. Offer only **Efforts**.

## Bootstrap

Before grilling:

1. `issue summary <effortId>` — confirm the `Effort:` line; read `Project:`
   and `Workspace:`. Any other target → refuse.
   **Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-workspace-gate.md`
   and apply it using this summary output (codebase lookup during the grill
   needs cwd = `Workspace:`).
2. **Read** `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-consult-supporting-doc.md`,
   then consult `codingStandards` per that file using the step-1 summary output
   (to avoid locking a plan direction the standards forbid — not for
   implementation detail in Task prose).
3. An opening message that carries a `Brief:` line → **## Follow-up
   session**. Every other opening message → **## Grill session**.

These verbs read and write the Effort's outline:

- `issue effort outline view <effortId>` prints the latest body. Its
  `version:` line is the saved version.
- `issue effort outline set <effortId> --file <path>` saves the next version
  when the text differs and prints that version. It does not start
  reconciliation. While a review draft is open, it is refused and names the
  owning review.

## Grill session

1. `issue effort idea view <effortId>` prints the idea text.
   `issue effort idea files <effortId>` lists the idea files. Write each
   image to `/tmp` with `issue effort idea download <effortId> <name>` and
   Read it.
2. `issue project get <projectId> trunk` — Project trunk (`<projectId>` from
   Bootstrap step 1).
3. `issue effort get <effortId> mergeBase` — printed branch → merge-base
   answer for **Merge-base first**; empty output → settle in **Merge-base
   first**.
4. Grill per **## Grill-me protocol**.
5. When the grill is ready, follow **## Conclude**.

After that save, a later message follows **## Continued planner**.

## Follow-up session

Grill from the brief, then save the outline. This session does not conclude.

1. `issue effort outline view <effortId>` prints the latest body. The opening
   message's `Version` is the version the brief was written against. Its
   `Execution gate`, `Code approval required`, `Merge base`, `Merge policy`,
   and `Out of band` are the Effort's plan settings. `unset` means that
   setting is not stored. Leave the settings as they are.
2. Resolve the research target before any grill question. When the opening
   message's `Merge base` names a branch other than the Project trunk,
   focused research passes that branch as `Ref`. When it is the trunk or
   `unset`, focused research omits `Ref`. Read the trunk with
   `issue project get <projectId> trunk` (`<projectId>` from Bootstrap
   step 1).
3. Grill the brief against that body. Follow **## Grill-me protocol** for
   the questions. Step 2 already settled the research target, so
   **Merge-base first** asks nothing further: every **Focused codebase
   research** spawn, including the directory-placement survey, uses that
   Workspace and `Ref`. When the grill is ready, save the next version in
   step 4.
4. Save the next version the way **## Continued planner** saves a revision.
   That save is this session's outline write. Stopping before it leaves
   the current version unchanged. The message that reports the save names
   `<effortId>` and the version the save printed, and tells the human to run
   **Update** on each open work root of the Effort that the change affects.
5. After that save, a later message follows **## Continued planner**.

## Continued planner

`issue effort outline view <effortId>` prints the latest body.

A message that asks for the outline text to change is a revision. Any other
message is context.

**Context.** Answer from the latest body. The saved version stays the current one.

**Revision.**

1. **Write the next body.** **Read**
   `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-publishing-voice.md`
   and follow it. Revise the latest body so the change is folded into the
   `##` sections it belongs to, keeping the outline shape from **## Conclude**
   step 1.
2. **Save it.** `issue effort outline set <effortId> --file <path>`. That
   save is the next version and does not start reconciliation. While a
   review draft is open, the command is refused and names the owning review;
   leave the saved body as it is and name that review in the final message.
   With no review draft open, the final message reports `<effortId>` and the
   version the save printed.

## Grill-me protocol (inline)

Interview the user relentlessly about every aspect of the plan until you reach
a **shared understanding**. Walk down each branch of the design tree, resolving
dependencies between decisions one-by-one. For each question, provide your
recommended answer.

Do **not** ask the user to choose Story vs Task grain, work root grain, or
slice decomposition — the decomposer slices the outline.
Reserve questions for product and dependency choices.

Keep asking one question at a time — do **not** show the outline mid-grill.

**Rules (mandatory):**

- **Merge-base first** — settle which git
  ref the plan is built on before any other grill question. Bootstrap
  step 3 of **## Grill session** — printed branch → that branch
  is the answer. Empty output → ask **one** question about which git ref
  the plan should be built on. That question recommends the Project
  **trunk** from **## Grill session** step 2 via `(recommended)` in the answer list.
  An answer equal to that trunk is **trunk**; any other answer is a
  **non-trunk branch**. **Trunk** — proceed with the rest of the grill;
  Focused codebase research uses the workspace working tree only (omit
  `Ref` in spawn stubs). Carry the answer and the merge policy (when
  non-trunk) through to **## Conclude**.
  - **Non-trunk branch** — ask **one** merge-policy question for the
    Effort's work roots next. Recommend
    **`pull-request`** via `(recommended)` in the answer list. Valid values:
    `pull-request`, `merge`, `manual`, `fast-forward`
    ([SPEC.md § Project merge policy](../../SPEC.md#project-merge-policy)).
  - **Non-trunk branch** — for every **Focused codebase research** spawn
    during the rest of the grill, pass the merge-base answer as `Ref` so
    research reads at that ref (see Spawn stubs).
- After the merge-base answer and before
  any other grill question, spawn one
  **Focused codebase research** (Spawn stubs; `role: issue-tracker-research`)
  whose `Research` surveys how the host repository already solves directory
  placement and what a directory's location means, test registration and
  invocation, how binaries and toolchains are located, and how dependencies
  get installed. Wait for its summary; findings stay in session and inform
  the grill.
- Ask **one question at a time**, waiting for feedback before continuing.
  Multiple questions at once is bewildering.
- Each question should be **succinct**.
- Recommended answers must **not** be part of the question text. Express them
  only via a `(recommended)` prefix in the **list of answers** (not inside the
  question).
- When a further **focused** codebase question or fact needs answering (cwd =
  bootstrap `Workspace:`), **delegate** research rather than reading widely
  yourself — spawn **Focused codebase research** (Spawn stubs); wait for its
  summary, then continue the grill.
- Product and dependency decisions remain the **stakeholder's** — including
  questions that impact **user or developer experience** (UX/DX). When unsure
  about any of these, do not resolve product direction yourself; put each
  decision to them and wait.
- **Mock-or-skip check** — judge whether the plan will create or change UI.
  When it will, ask this check once you believe the product seams are
  closed, before any mockup round. It is **one** question that names every
  affected **screen** as **mock** or **skip**, each with a one-line reason —
  the unit is the screen: changes that land together on one screen are one
  entry. Mark a screen skip only when every change on it is small; mark
  every other screen mock. A change is small when every part of it is
  copy-only, layout-preserving, or reuses an existing pattern as-is. A new
  screen, a new layout, a new interaction, or a new pattern is not small.
  The answer list carries each answer's consequence:
  - **Start** — run a mockup round for each mock screen, one screen at a
    time, then go to the outline. For each, **Read**
    `/root/.cursor/plugins/local/issue-tracker/skills/issue-tracker-mockup/SKILL.md`
    and follow it, naming that screen and passing the issue being planned as
    its argument. What you do with what a round returns is
    **## What a round returns** below. With no mock screen, go straight to
    the outline.
  - **Keep grilling** — resume the grill, and ask this check again the next
    time you believe the seams are closed.
  - **Amend** — the reply moves named screens between mock and skip. Treat
    it as **Start** on the amended list, without asking the check again. A
    screen the reply does not name stays as the check proposed it.
- **Do not enact** the plan (no tracker writes that materialize work)
  until **## Conclude** runs `issue effort conclude`, or a **## Follow-up
  session** saves the next outline version.
- Do **not** ask a separate pre-outline “shared understanding?” confirm.
  When the grill is ready, an idea grill goes to **## Conclude**, and a
  follow-up session goes to its save.

This protocol is **inlined here**. Do **not** add or invoke a separate
plugin-local grill-me skill.

## What a round returns

A round posts its captures and then waits on you. Conformance is judged
inside the round, so the stakeholder judges only whether the direction lets
the vision flourish — no question you ask sends them to the `designSystem`
doc.

- **Mockup feedback** — take the mockup round's Feedback step with the
  redirection. That step resumes `issue-tracker-mockup-author` with the
  redirection as its feedback and leaves `issue-tracker-design-conformance`
  idle.

- **Conformant return** — post it, then ask **one** question about
  vision-level fit: whether this direction serves the product the plan is
  for. Put your own small tweaks for the direction in that same message.
  The answer takes one of two branches:
  - **Satisfied, or asks only for small changes** — small as the
    **Mock-or-skip check** defines it. The answer accepts the direction with
    your tweaks and any it adds. Take that direction id to the round's
    acceptance beat, and in the message that posts the acceptance, say the
    direction is accepted with those tweaks. Ask no further yes/no.
  - **Asks for a change that is not small, or for another direction** — that
    request and your own tweaks are the redirection. Take **Mockup feedback**.
    Neither the direction nor those tweaks are accepted. It never starts a
    second round for that screen.
- **Held tweak wording** — hold the wording of every accepted tweak, yours
  and the stakeholder's, with its direction id through to the outline.
- **Escalated return** — post the captures together with the violations the
  round named, labelled as failing conformance. Then ask **one** question
  whose three answers each carry their consequence in the answer list:
  - **Accept as it is** — the direction goes to the round's acceptance beat
    exactly as a conformant one does, and is carried forward like one.
  - **Redirect** — the stakeholder's redirection takes **Mockup feedback**.
  - **Drop** — from `/root/.cursor/plugins/local/issue-tracker/app` run
    `npm run outline-mockups -- directions <effortId>`. When that lists
    `<directionId>`, run
    `npm run outline-mockups -- drop <effortId> <directionId>`.
    That removes the live bundle and deletes that direction's stories from
    the replay tree. `harness.json`, `package.json`, and the other
    directions stay, and a running Storybook updates in place. Name that
    direction id in the note to the mockup author; the name is the author's
    context for the drop. When directions does not list `<directionId>`, stop that conversation's stack with
    `npm run mockup-stack -- stop <conversationId> --ended`. The round ends
    for that screen with no direction, and the plan proceeds without one.
- **A new product question** — when a return raises a product or dependency
  decision the grill has not settled, ask it and have it answered before the
  next screen's round starts.
- **Before the outline** — every mock screen's round ends in an accepted
  direction or a drop before you show the outline.

## Conclude

When the grill is ready (no extra pre-outline confirm):

1. **Write the outline.** **Read**
   `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-publishing-voice.md`
   and follow it. The body opens with `# Background`, then
   `# Implementation` with one `##` section per feature area of concern. It
   has no work root or Story headings and no implementation order; slicing
   belongs to the decomposer. The section covering each screen whose round
   accepted a direction names that direction id and states its held tweak
   wording.
2. **Save it.** `issue effort outline set <effortId> --file <path>`. The
   first save is version 1.
3. **Judge the code-gate verdict** against the gate rubric's
   `## Code does not need approval when`. **Read**
   `/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-consult-supporting-doc.md`
   and consult `gateRubric` per that file using the Bootstrap summary.
   No rubric, or no clause that clearly exempts this outline, is `gated`.
   A clause that clearly exempts it is `start`. The judgment uses that
   section only.
4. **Record the grill's merge settings on the Effort.** When the merge base
   is trunk, run `issue effort set <effortId> mergePolicy --clear`. When it
   is not trunk and **## Grill session** step 3 did not print a branch, run
   `issue effort set <effortId> mergeBase <branch>`. When it is not trunk,
   run `issue effort set <effortId> mergePolicy <policy>` with the policy the
   grill settled (`pull-request`, `merge`, `manual`, or `fast-forward`).
5. **Conclude.**
   `issue effort conclude <effortId> --code-gate-verdict <gated|start>`.
   A zero exit prints `concludedAt`. When a decomposer started, the next
   line is that session id. When stderr says the Effort concluded and the
   decomposer did not start, the write landed and that stderr is the final
   message. Stop. The final message reports `<effortId>`, the saved
   version, the verdict, and whether a decomposer started.

## Spawn stubs

Pass these as the Cursor Task `prompt`. Inline the fields each stub lists.
Children own static behavior via their `agents/*.md` files — do not paste
workflow instructions here.

**Delegation** — **Read**
`/root/.cursor/plugins/local/issue-tracker/agents/_issue-tracker-delegation.md`.

**Focused codebase research** — `role: issue-tracker-research`

> Research: `<focused question>`. Workspace: `<absolute workspace path>`.
> Seed paths (if any): `<paths>`. Ref: `<git ref>` (optional).

## Rules

- Tracker writes that create work happen when conclude starts a decomposer. A revision, and each save a follow-up session lands, is an outline save and does not start reconciliation.
- Do not edit workspace product source as part of planning (plan artifact /
  grill research reads only).
- Do not start `issue-tracker-work` yourself.
