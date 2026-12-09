type NavigatorWithUAData = Navigator & {
  userAgentData?: { platform?: string };
};

export interface MarkSlowHotkeyConfig {
  /** Platform hotkey label shown in tooltips and empty-state hints. */
  readonly shortcut: string;
  /** Tooltip text for the sidebar action, naming only this platform's hotkey. */
  readonly tooltip: string;
  /** WAI-ARIA `aria-keyshortcuts` value for this platform's hotkey. */
  readonly ariaKeyShortcuts: string;
  readonly primaryModifier: "metaKey" | "ctrlKey";
  readonly otherModifier: "ctrlKey" | "metaKey";
}

const PLATFORM_HOTKEYS: Record<"mac" | "other", MarkSlowHotkeyConfig> = {
  mac: {
    shortcut: "⌘⇧.",
    tooltip: "Mark slow — ⌘⇧.",
    ariaKeyShortcuts: "Meta+Shift+.",
    primaryModifier: "metaKey",
    otherModifier: "ctrlKey",
  },
  other: {
    shortcut: "Ctrl+Shift+.",
    tooltip: "Mark slow — Ctrl+Shift+.",
    ariaKeyShortcuts: "Control+Shift+.",
    primaryModifier: "ctrlKey",
    otherModifier: "metaKey",
  },
};

function isMacPlatform(): boolean {
  const nav = navigator as NavigatorWithUAData;
  const platform = nav.userAgentData?.platform || nav.platform;
  if (platform) return /^mac/i.test(platform);
  return /Macintosh/i.test(nav.userAgent);
}

/** Hotkey configuration for the viewer's current platform. */
export function markSlowHotkeyForPlatform(): MarkSlowHotkeyConfig {
  return isMacPlatform() ? PLATFORM_HOTKEYS.mac : PLATFORM_HOTKEYS.other;
}

/**
 * Whether `event` matches the Mark slow chord for `hotkey`. Matches `.` or `>`
 * (shifted `.` on QWERTY) and physical `Period` when the active layout does not
 * map it to a letter (e.g. Dvorak V).
 */
export function isMarkSlowHotkey(
  event: KeyboardEvent,
  hotkey: MarkSlowHotkeyConfig,
): boolean {
  if (event.repeat || !event.shiftKey || event.altKey) return false;
  const primaryDown = event[hotkey.primaryModifier];
  const otherDown = event[hotkey.otherModifier];
  if (!primaryDown || otherDown) return false;
  return (
    event.key === "." ||
    event.key === ">" ||
    (event.code === "Period" && !/^[a-z]$/i.test(event.key))
  );
}
