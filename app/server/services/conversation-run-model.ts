import type { ModelSelection } from "@cursor/sdk";
import { PinResolutionError, resolvePin } from "./model-pins.js";

export type ConversationRunModel =
  | { ok: true; model: ModelSelection }
  | { ok: false; message: string };

/**
 * The selection a conversation run sends for its stored model value, or a
 * one-line refusal naming that value, why it cannot run, and the fix. A
 * retired built-in runs on the live pin its chain ends at.
 */
export function resolveConversationRunModel(stored: string): ConversationRunModel {
  try {
    return { ok: true, model: resolvePin(stored) };
  } catch (err) {
    if (!(err instanceof PinResolutionError)) throw err;
    return {
      ok: false,
      message: `Can't run this conversation: ${err.message}. Pick an available pin for it, or edit the pin in settings.`,
    };
  }
}
