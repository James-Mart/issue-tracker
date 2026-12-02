import type { ExecutionGate } from "@server/schemas";

/** "Start implementation automatically": each choice and the execution gate it stores. */
export const START_IMPLEMENTATION_OPTIONS = [
  { slug: "yes", gate: false, label: "Yes" },
  { slug: "no", gate: true, label: "No, wait for me" },
  { slug: "auto", gate: "auto", label: "Auto: wait only if code approval is required" },
] as const satisfies readonly { slug: string; gate: ExecutionGate; label: string }[];

function optionWhere(
  matches: (option: (typeof START_IMPLEMENTATION_OPTIONS)[number]) => boolean,
  described: string,
) {
  const option = START_IMPLEMENTATION_OPTIONS.find(matches);
  if (!option) throw new Error(`no "Start implementation automatically" choice for ${described}`);
  return option;
}

export function startImplementationSlug(gate: ExecutionGate): string {
  return optionWhere((option) => option.gate === gate, String(gate)).slug;
}

export function gateForStartImplementation(slug: string): ExecutionGate {
  return optionWhere((option) => option.slug === slug, slug).gate;
}
