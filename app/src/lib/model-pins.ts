import { labelStoredModelId } from "@server/services/built-in-model-pins";
import type {
  ModelPinsView,
  PinAvailability,
  PinView,
} from "@server/services/model-pins";

export { labelStoredModelId };

export type StoredPinState =
  | { kind: "empty" }
  | { kind: "available"; pin: PinView }
  | {
      kind: "retired";
      storedId: string;
      resolvesTo: string;
      unavailableReason: string | null;
    }
  | {
      kind: "unavailable";
      storedId: string;
      reason: string;
    };

export type StoredPinSummary = {
  storedId: string;
  resolvesTo?: string;
  unavailableReason: string | null;
  title: string;
};

/** Short UI marker naming why a pin is unavailable against the catalog. */
export function formatPinUnavailableMarker(
  availability: Extract<PinAvailability, { state: "unavailable" }>,
): string {
  switch (availability.reason) {
    case "base-model-gone":
      return "Not in catalog · base model";
    case "value-gone":
      return availability.parameter && availability.value !== undefined
        ? `Not in catalog · ${availability.parameter}=${availability.value}`
        : "Not in catalog · parameter value";
    case "missing-parameter":
      return availability.parameter
        ? `Incomplete · missing ${availability.parameter}`
        : "Incomplete · missing parameter";
  }
}

function isAvailablePin(pin: PinView): boolean {
  return pin.availability.state === "available";
}

export function availablePins(
  view: ModelPinsView,
  excludePinId?: string,
): PinView[] {
  return view.pins.filter(
    (pin) =>
      isAvailablePin(pin) &&
      (excludePinId === undefined || pin.id !== excludePinId),
  );
}

/** Returns `id` when `pins` contains it as an available pin. */
export function availablePinId(
  pins: readonly PinView[],
  id: string,
): string | undefined {
  return pins.find((pin) => pin.id === id && isAvailablePin(pin))?.id;
}

export function inspectStoredPin(
  value: string,
  view: ModelPinsView,
): StoredPinState {
  if (!value) return { kind: "empty" };

  const live = view.pins.find((pin) => pin.id === value);
  if (live) {
    if (live.availability.state === "available") {
      return { kind: "available", pin: live };
    }
    return {
      kind: "unavailable",
      storedId: value,
      reason: formatPinUnavailableMarker(live.availability),
    };
  }

  const retired = view.retired.find((entry) => entry.id === value);
  if (retired) {
    const successor = view.pins.find((pin) => pin.id === retired.resolvesTo);
    if (!successor) {
      throw new Error(
        `Retired built-in pin "${value}" resolves to missing pin "${retired.resolvesTo}"`,
      );
    }
    const unavailableReason =
      successor.availability.state === "unavailable"
        ? formatPinUnavailableMarker(successor.availability)
        : null;
    return {
      kind: "retired",
      storedId: value,
      resolvesTo: retired.resolvesTo,
      unavailableReason,
    };
  }

  return {
    kind: "unavailable",
    storedId: value,
    reason: "Not a pin",
  };
}

export function summarizeStoredPin(
  stored: Exclude<StoredPinState, { kind: "empty" }>,
): StoredPinSummary {
  switch (stored.kind) {
    case "available": {
      const nick = stored.pin.nickname?.trim();
      return {
        storedId: stored.pin.id,
        unavailableReason: null,
        title: nick ? `${nick} (${stored.pin.id})` : stored.pin.id,
      };
    }
    case "retired": {
      const base = labelStoredModelId(stored.storedId);
      return {
        storedId: stored.storedId,
        resolvesTo: stored.resolvesTo,
        unavailableReason: stored.unavailableReason,
        title: stored.unavailableReason
          ? `${base} — Unavailable: ${stored.unavailableReason}`
          : base,
      };
    }
    case "unavailable":
      return {
        storedId: stored.storedId,
        unavailableReason: stored.reason,
        title: `${stored.storedId} — Unavailable: ${stored.reason}`,
      };
  }
}

export function summaryFromStored(
  stored: StoredPinState | null,
): StoredPinSummary | null {
  return stored && stored.kind !== "empty" ? summarizeStoredPin(stored) : null;
}

export function storedPinSummary(
  value: string,
  view: ModelPinsView | undefined,
): StoredPinSummary | null {
  return summaryFromStored(view ? inspectStoredPin(value, view) : null);
}
