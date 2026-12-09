import { useEffect } from "react";
import { useMarkSlow } from "../api/mutations";
import { isMarkSlowHotkey, markSlowHotkeyForPlatform } from "../lib/mark-slow-hotkey";

/**
 * Bind the global Mark slow hotkey (`Ctrl+Shift+.`, or `⌘+Shift+.` on macOS)
 * on every screen, including while focus is in a text field.
 */
export function useMarkSlowHotkey(): void {
  const markSlow = useMarkSlow();

  useEffect(() => {
    const hotkey = markSlowHotkeyForPlatform();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isMarkSlowHotkey(event, hotkey)) return;
      event.preventDefault();
      event.stopPropagation();
      markSlow();
    };
    // Capture so focused inputs or editors that stop keydown propagation cannot
    // swallow the shortcut; interaction tracing registers earlier in main.tsx
    // and still opens the key interaction before this runs.
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [markSlow]);
}
