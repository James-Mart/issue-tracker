import type { Command } from "commander";
import type {
  PinAvailability,
  PinView,
  RetiredBuiltIn,
} from "./server/services/model-pins.js";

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
        console.log(formatPinList(pins, retired, formatPinAvailability));
      }),
    );
}

/**
 * One tab-separated line per live pin (`<id>\t<nickname>\t<baseModel>\t<params>\t<availability>`),
 * followed by one line per retired built-in (`<id>\t-\t-\t-\tretired -> <resolvesTo>`).
 */
export function formatPinList(
  pins: readonly PinView[],
  retired: readonly RetiredBuiltIn[],
  formatAvailability: (availability: PinAvailability) => string,
): string {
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
      formatAvailability(pin.availability),
    ].join("\t");
  });
  for (const entry of retired) {
    lines.push(
      [entry.id, "-", "-", "-", `retired -> ${entry.resolvesTo}`].join("\t"),
    );
  }
  return lines.join("\n");
}
