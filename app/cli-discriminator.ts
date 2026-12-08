import type { Command } from "commander";
import { withFreshPinCatalog } from "./cli-refresh-catalog.js";
import type {
  DiscriminatorCell,
  DiscriminatorView,
} from "./server/discriminator.js";
import { labelStoredModelId } from "./server/services/built-in-model-pins.js";
import { implementLevels, planLevels } from "./server/schemas/discriminator.js";

type Run = (action: () => unknown) => Promise<void>;

export function registerDiscriminatorCommands(program: Command, run: Run): void {
  const discriminator = program
    .command("discriminator")
    .description("read the app-wide model-mapping store");

  discriminator
    .command("view")
    .description(
      "print both model matrices; append unavailable when a stored key is not an available pin",
    )
    .action(() =>
      run(async () => {
        const { readDiscriminatorView } = await withFreshPinCatalog(() =>
          import("./server/discriminator.js"),
        );
        console.log(formatDiscriminatorView(readDiscriminatorView()));
      }),
    );
}

/** One line per cell: `<matrix> <row> <column> <key>`, plus ` unavailable` when flagged. */
function formatDiscriminatorView(view: DiscriminatorView): string {
  return [
    ...cellLines("implement", implementLevels, implementLevels, view.implement),
    ...cellLines("plan", planLevels, planLevels, view.plan),
  ].join("\n");
}

function cellLines<R extends string, C extends string>(
  matrix: string,
  rows: readonly R[],
  columns: readonly C[],
  cells: Record<R, Record<C, DiscriminatorCell>>,
): string[] {
  return rows.flatMap((row) =>
    columns.map((column) => {
      const cell = cells[row][column];
      const mark = cell.unavailable ? " unavailable" : "";
      return `${matrix} ${row} ${column} ${labelStoredModelId(cell.key)}${mark}`;
    }),
  );
}
