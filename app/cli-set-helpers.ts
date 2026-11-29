import { z } from "zod";
import { coerceBoolean, coerceJson } from "./cli-coerce.js";
import { readCliFileArg } from "./cli-io.js";
import { formatZodError } from "./server/schemas/issue.js";

const nonEmptyString = z.string().min(1);

export function resolveFileOrValue(
  value: string | undefined,
  file: string | undefined,
): string | undefined {
  if (file !== undefined) {
    if (value !== undefined) {
      throw new Error("--file cannot be combined with a positional value");
    }
    return readCliFileArg(file);
  }
  return value;
}

export type ArraySetOptions = {
  clear?: boolean;
  file?: string;
  add?: string[];
  remove?: string[];
  rename?: string[];
};

function countArraySetModes(
  value: string | undefined,
  opts: ArraySetOptions,
): string[] {
  const modes: string[] = [];
  if (value !== undefined) modes.push("value");
  if (opts.file !== undefined) modes.push("--file");
  if (opts.clear) modes.push("--clear");
  if (opts.add !== undefined) modes.push("--add");
  if (opts.remove !== undefined) modes.push("--remove");
  if (opts.rename !== undefined) modes.push("--rename");
  return modes;
}

export function formatModes(modes: string[]): string {
  return modes.join(", ");
}

/** Resolve a string-array field for issue/effort `set` (clear, add, remove, or full replace). */
export function parseStringArraySet(
  field: string,
  value: string | undefined,
  opts: ArraySetOptions,
  current: string[] | undefined,
): string[] {
  if (opts.rename !== undefined) {
    throw new Error("--rename is only valid for project labels");
  }
  const modes = countArraySetModes(value, opts);
  if (modes.length === 0) {
    throw new Error(
      `provide a JSON array value, --file, --add, --remove, or --clear for ${field}`,
    );
  }
  if (modes.length > 1) {
    throw new Error(
      `value, --file, --clear, --add, and --remove are mutually exclusive (got ${formatModes(modes)})`,
    );
  }
  if (opts.clear) {
    return [];
  }
  if (opts.add !== undefined) {
    const base = current ?? [];
    const existing = new Set(base);
    return [...base, ...opts.add.filter((id) => !existing.has(id))];
  }
  if (opts.remove !== undefined) {
    const base = current ?? [];
    const removeSet = new Set(opts.remove);
    return base.filter((id) => !removeSet.has(id));
  }
  const raw = resolveFileOrValue(value, opts.file);
  if (raw === undefined) {
    throw new Error(`provide a value for ${field}`);
  }
  const parsed = coerceJson(raw, field);
  const result = z.array(nonEmptyString).safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `invalid ${field}: ${formatZodError(result.error, "expected a JSON array of non-empty strings")}`,
    );
  }
  return result.data;
}

export function coerceNeedsAttentionSetPatch(
  value: string | undefined,
  clear: boolean,
  reason: string | undefined,
): { needsAttention: boolean; attentionReason: string | null } {
  if (clear) {
    if (value !== undefined) {
      throw new Error("--clear does not take a value");
    }
    return { needsAttention: false, attentionReason: null };
  }
  if (value === undefined) {
    throw new Error("provide a value for needsAttention");
  }
  const on = coerceBoolean(value, "needsAttention");
  if (on) {
    if (!reason) {
      throw new Error("provide --reason <text> when setting needsAttention true");
    }
    return { needsAttention: true, attentionReason: reason };
  }
  return { needsAttention: false, attentionReason: null };
}