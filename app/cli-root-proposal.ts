import { Option, type Command } from "commander";
import { readCliFileArg } from "./cli-io.js";
import { withFreshPinCatalog } from "./cli-refresh-catalog.js";
import { DECOMPOSER_SLOTS, type DecomposerSlot } from "./server/decomposer-slots.js";
import { SHAPE_GATES, type ShapeGate } from "./server/schemas/work-root-proposal.js";

type Run = (action: () => unknown) => Promise<void>;

const slotOption = (): Option =>
  new Option("--slot <slot>", "proposal slot").choices(DECOMPOSER_SLOTS);

/** `issue root proposal set|approve|discard|view <rootId> …`. */
export function registerRootProposalCommands(kindCmd: Command, run: Run): void {
  const proposal = kindCmd
    .command("proposal")
    .description("shape proposals: a work root's Stories, in stack order, with no Tasks");

  proposal
    .command("set")
    .argument("<rootId>", "work root id")
    .addOption(slotOption().makeOptionMandatory())
    .requiredOption(
      "--file <path>",
      "YAML proposal { root, children, leftOut? } (use - for stdin)",
    )
    .addOption(
      new Option("--shape-gate <gate>", "on stores the proposal; off creates its Stories now")
        .choices(SHAPE_GATES)
        .makeOptionMandatory(),
    )
    .description(
      "save a proposal in a slot, replacing what it stored; with the shape gate off, create its Stories instead",
    )
    .action(
      (rootId: string, opts: { slot: DecomposerSlot; file: string; shapeGate: ShapeGate }) =>
        run(async () => {
          const [{ parse: parseYaml }, { saveProposal }] = await Promise.all([
            import("yaml"),
            import("./server/services/work-root-proposals.js"),
          ]);
          const result = await saveProposal(
            rootId,
            opts.slot,
            parseYaml(readCliFileArg(opts.file)),
            opts.shapeGate,
          );
          if (result.shapeGate === "on") {
            console.log(`${result.slot.slot}: ${result.slot.state}`);
          } else {
            console.log(`created: ${result.created.length} (${result.created.join(", ")})`);
          }
        }),
    );

  proposal
    .command("approve")
    .argument("<rootId>", "work root id")
    .addOption(slotOption())
    .description(
      "apply a ready proposal: create its Stories and send its decomposer the fill turn; prints the work root's id. --slot is required when two slots are ready",
    )
    .action((rootId: string, opts: { slot?: DecomposerSlot }) =>
      run(async () => {
        const [{ agentSessions }, { approveProposal }] =
          await withFreshPinCatalog(() =>
            Promise.all([
              import("./server/services/agent-sessions.js"),
              import("./server/services/shape-gate.js"),
            ]),
          );
        console.log(await approveProposal(rootId, opts.slot, agentSessions));
      }),
    );

  proposal
    .command("discard")
    .argument("<rootId>", "work root id")
    .description(
      "drop every proposal; archive the work root when its decomposition created it and its plan is not released",
    )
    .action((rootId: string) =>
      run(async () => {
        const [{ agentSessions }, { discardProposals }] = await Promise.all([
          import("./server/services/agent-sessions.js"),
          import("./server/services/shape-gate.js"),
        ]);
        const { archived } = await discardProposals(rootId, agentSessions);
        console.log(archived ? `archived: ${rootId}` : `discarded: ${rootId}`);
      }),
    );

  proposal
    .command("view")
    .argument("<rootId>", "work root id")
    .addOption(slotOption())
    .description("print a slot's state and proposal; without --slot, every slot")
    .action((rootId: string, opts: { slot?: DecomposerSlot }) =>
      run(async () => {
        const [{ stringify: stringifyYaml }, { viewProposal, viewProposals }] =
          await Promise.all([
            import("yaml"),
            import("./server/services/work-root-proposals.js"),
          ]);
        const views = opts.slot ? [viewProposal(rootId, opts.slot)] : viewProposals(rootId);
        process.stdout.write(views.map((view) => stringifyYaml(view)).join("---\n"));
      }),
    );
}
