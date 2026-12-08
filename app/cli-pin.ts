import type { Command } from "commander";
import {
  formatPinAvailability,
  listPinsView,
  type PinView,
} from "./server/services/model-pins.js";

type Run = (action: () => unknown) => Promise<void>;

export function registerPinCommands(program: Command, run: Run): void {
  const pin = program
    .command("pin")
    .description("read model pins and their catalog availability");

  pin
    .command("list")
    .description(
      "print one line per pin: id, nickname, base model, parameter values, and availability",
    )
    .action(() =>
      run(async () => {
        const { pins } = await listPinsView();
        console.log(formatPinList(pins));
      }),
    );
}

/** One line per pin: `<id>\t<nickname>\t<baseModel>\t<params>\t<availability>`. */
export function formatPinList(pins: readonly PinView[]): string {
  return pins
    .map((pin) => {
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
    })
    .join("\n");
}
