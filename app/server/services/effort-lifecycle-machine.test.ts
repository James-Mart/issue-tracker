import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  EFFORT_TRANSITIONS,
  mermaidTransition,
  ROOT_STATE_IDS,
  ROOT_TRANSITIONS,
  TERMINAL,
  transitionLabel,
  type Transition,
} from "./effort-lifecycle-machine.js";

const SPEC = readFileSync(join(__dirname, "../../../SPEC.md"), "utf8");

/** The text under `### heading` in SPEC § Effort lifecycle, up to the next heading. */
function specSection(heading: string): string {
  const lifecycle = SPEC.slice(SPEC.indexOf("\n## Effort lifecycle\n"));
  const start = lifecycle.indexOf(`\n### ${heading}\n`);
  expect(start).toBeGreaterThan(-1);
  const rest = lifecycle.slice(start + heading.length + 6);
  return rest.slice(0, rest.search(/\n#{2,3} /));
}

function diagramEdges(section: string): string[] {
  const diagram = /```mermaid\n([\s\S]*?)```/.exec(section)![1];
  return diagram
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.includes("-->"));
}

function tableRows(section: string): string[][] {
  return section
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| From "))
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim()),
    );
}

function expectedRows<S extends string>(
  transitions: readonly Transition<S>[],
  idOf: (state: S) => string,
): string[][] {
  const cell = (state: S | typeof TERMINAL) => (state === TERMINAL ? "`[*]`" : idOf(state));
  return transitions.map((transition) => [
    cell(transition.from),
    cell(transition.to),
    transitionLabel(transition),
    (transition.actions ?? []).map((action) => `\`${action}\``).join(", "),
  ]);
}

describe.each([
  { heading: "Effort states", transitions: EFFORT_TRANSITIONS, idOf: (state: string) => state },
  {
    heading: "Work root states",
    transitions: ROOT_TRANSITIONS,
    idOf: (state: string) => ROOT_STATE_IDS[state as keyof typeof ROOT_STATE_IDS],
  },
])("SPEC § $heading", ({ heading, transitions, idOf }) => {
  const section = specSection(heading);

  it("draws the transition table's steps", () => {
    expect(diagramEdges(section)).toEqual(
      transitions.map((transition) => mermaidTransition(transition, idOf)),
    );
  });

  it("lists the transition table's steps", () => {
    expect(tableRows(section)).toEqual(expectedRows(transitions, idOf));
  });
});
