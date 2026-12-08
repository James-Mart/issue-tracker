export type PinHintCandidate = {
  id: string;
  baseModel: string;
};

const MAX_CLOSEST_PINS = 3;

/** Suffix suggesting the closest available pins and `issue pin list` on a refused write. */
export function formatWritablePinHint(
  value: string,
  available: readonly PinHintCandidate[],
): string {
  const closest = closestPinIds(value, available);
  if (closest.length === 0) {
    return "run `issue pin list` to see available pins";
  }
  return `closest pins: ${closest.join(", ")}; run \`issue pin list\` to see available pins`;
}

function closestPinIds(
  value: string,
  available: readonly PinHintCandidate[],
): string[] {
  if (available.length === 0) return [];
  const needle = value.trim().toLowerCase();

  const byBaseModel: PinHintCandidate[] = [];
  const rest: PinHintCandidate[] = [];
  for (const pin of available) {
    if (
      pin.baseModel === value ||
      (needle.length > 0 && pin.baseModel.toLowerCase() === needle)
    ) {
      byBaseModel.push(pin);
    } else {
      rest.push(pin);
    }
  }

  const rankedRest = rest
    .map((pin, index) => ({
      id: pin.id,
      index,
      contains: needle.length >= 2 && pin.id.toLowerCase().includes(needle),
      distance: levenshtein(needle, pin.id.toLowerCase()),
    }))
    .sort((a, b) => {
      if (a.contains !== b.contains) return a.contains ? -1 : 1;
      if (a.distance !== b.distance) return a.distance - b.distance;
      return a.index - b.index;
    })
    .map((entry) => entry.id);

  const baseModelIds = byBaseModel.map((pin) => pin.id);
  const limit = Math.max(MAX_CLOSEST_PINS, baseModelIds.length);
  return [...baseModelIds, ...rankedRest].slice(0, limit);
}

function levenshtein(left: string, right: string): number {
  if (left === right) return 0;
  if (left.length === 0) return right.length;
  if (right.length === 0) return left.length;

  let prev = Array.from({ length: right.length + 1 }, (_, i) => i);
  let curr = new Array<number>(right.length + 1);

  for (let i = 1; i <= left.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[right.length]!;
}
