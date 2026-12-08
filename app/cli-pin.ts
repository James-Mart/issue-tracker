import type { Command } from "commander";

type Run = (action: () => unknown) => Promise<void>;

export function registerPinCommands(program: Command, run: Run): void {
  const pin = program
    .command("pin")
    .description("read model pins and their catalog availability");

  pin
    .command("list")
    .description(
      "print one line per pin (id, nickname, base model, parameter values, availability), followed by retired built-ins",
    )
    .action(() =>
      run(async () => {
        const { formatPinAvailability, listPinsView } = await import(
          "./server/services/model-pins.js"
        );
        const { pins, retired } = await listPinsView();
        const lines = pins.map((pin) => {
          const nickname = pin.nickname ?? "-";
          const params =
            pin.params.length > 0
              ? pin.params.map((param) => `${param.id}=${param.value}`).join(", ")
              : "-";
          return [
            pin.id,
            nickname,
            pin.baseModel,
            params,
            formatPinAvailability(pin.availability),
          ].join("\t");
        });
        for (const entry of retired) {
          lines.push(
            [entry.id, "-", "-", "-", `retired -> ${entry.resolvesTo}`].join(
              "\t",
            ),
          );
        }
        console.log(lines.join("\n"));
      }),
    );
}
