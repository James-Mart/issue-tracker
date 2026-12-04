import { create } from "zustand";

const SHOW_TOOL_USE_STORAGE_KEY = "issue-tracker.show-tool-use";

function readStoredShowToolUse(): boolean {
  const storage = globalThis.localStorage;
  if (typeof storage?.getItem !== "function") return true;
  return storage.getItem(SHOW_TOOL_USE_STORAGE_KEY) !== "false";
}

function writeStoredShowToolUse(value: boolean): void {
  const storage = globalThis.localStorage;
  if (typeof storage?.setItem !== "function") return;
  storage.setItem(SHOW_TOOL_USE_STORAGE_KEY, String(value));
}

interface TranscriptPreferencesState {
  /** When false, transcripts omit ordinary tool calls; delegations still render. */
  showToolUse: boolean;
  setShowToolUse: (value: boolean) => void;
}

/** Browser-local transcript display preferences, shared by every transcript view. */
export const useTranscriptPreferencesStore = create<TranscriptPreferencesState>(
  (set) => ({
    showToolUse: readStoredShowToolUse(),
    setShowToolUse: (value) => {
      writeStoredShowToolUse(value);
      set({ showToolUse: value });
    },
  }),
);
