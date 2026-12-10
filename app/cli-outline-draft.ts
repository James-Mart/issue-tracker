import type { Command } from "commander";
import { readCliFileArg } from "./cli-io.js";

type Run = (action: () => unknown) => Promise<void>;

/**
 * `draft set|approve|discard` under `parent`. `idArg.require` refuses an id
 * this namespace does not address before the draft is touched.
 */
export function registerOutlineDraftCommands(
  parent: Command,
  run: Run,
  idArg: { name: string; description: string; require: (id: string) => void },
): void {
  const draft = parent
    .command("draft")
    .description(
      "the outline's one pending body, owned by a review's or a Story's outline check",
    );

  draft
    .command("set")
    .argument(idArg.name, idArg.description)
    .argument("<file>", "draft body (use - for stdin)")
    .description("open the outline-check draft, or replace its text")
    .action((id: string, file: string) =>
      run(async () => {
        idArg.require(id);
        const { setOutlineDraft } = await import(
          "./server/services/outline-draft-gate.js"
        );
        return setOutlineDraft(id, readCliFileArg(file));
      }),
    );

  for (const [verdict, name, description] of [
    ["yes", "approve", "settle the outline-check gate as yes"],
    ["not-now", "discard", "settle the outline-check gate as not-now"],
  ] as const) {
    draft
      .command(name)
      .argument(idArg.name, idArg.description)
      .description(description)
      .action((id: string) =>
        run(async () => {
          idArg.require(id);
          const { settleOutlineDraft } = await import(
            "./server/services/outline-draft-gate.js"
          );
          const { formatOutlineCheckVerdict } = await import(
            "./server/services/review-outline-check.js"
          );
          const check = await settleOutlineDraft(id, verdict);
          process.stdout.write(`${formatOutlineCheckVerdict(check)}\n`);
        }),
      );
  }
}
