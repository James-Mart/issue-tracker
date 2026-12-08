import type { Command } from "commander";
import { readCliFileArg } from "./cli-io.js";
import { registerOutlineDraftCommands } from "./cli-outline-draft.js";
import { requireEffortDirectory } from "./server/services/effort-store.js";

type Run = (action: () => unknown) => Promise<void>;

export function registerEffortOutlineCommands(effort: Command, run: Run): void {
  const outline = effort
    .command("outline")
    .description("the Effort's saved outline");

  outline
    .command("view")
    .argument("<effortId>", "effort id")
    .option("--version <n>", "print body version n instead of the latest")
    .description("print a saved outline body")
    .action((id: string, opts: { version?: string }) =>
      run(async () => {
        const { outlineForView } = await import(
          "./server/services/effort-outline.js"
        );
        const view = outlineForView(id, opts.version);
        console.log(`id: ${id}`);
        console.log(`version: ${view.version}`);
        console.log();
        console.log(view.body);
      }),
    );

  outline
    .command("set")
    .argument("<effortId>", "effort id")
    .requiredOption("--file <path>", "outline body (use - for stdin)")
    .description("save the next outline version when the text differs")
    .action((id: string, opts: { file: string }) =>
      run(async () => {
        const { saveOutline } = await import(
          "./server/services/effort-outline.js"
        );
        const saved = await saveOutline(id, readCliFileArg(opts.file));
        console.log(saved.version);
      }),
    );

  outline
    .command("versions")
    .argument("<effortId>", "effort id")
    .description("list saved outline versions, oldest first")
    .action((id: string) =>
      run(async () => {
        const { outlineVersionNumbers } = await import(
          "./server/services/effort-outline.js"
        );
        for (const version of outlineVersionNumbers(id)) {
          process.stdout.write(`${version}\n`);
        }
      }),
    );

  outline
    .command("diff")
    .argument("<effortId>", "effort id")
    .argument("<from>", "body version to diff from")
    .argument("<to>", "body version to diff to")
    .description("unified diff of two saved outline bodies")
    .action((id: string, fromRaw: string, toRaw: string) =>
      run(async () => {
        const { outlineDiff, parseEffortOutlineVersion } = await import(
          "./server/services/effort-outline.js"
        );
        process.stdout.write(
          outlineDiff(
            id,
            parseEffortOutlineVersion(fromRaw),
            parseEffortOutlineVersion(toRaw),
          ),
        );
      }),
    );

  registerOutlineDraftCommands(outline, run, {
    name: "<effortId>",
    description: "effort id",
    require: requireEffortDirectory,
  });
}
