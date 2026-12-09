import { Timer } from "lucide-react";
import {
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useMarkSlow } from "../api/mutations";
import { markSlowHotkeyForPlatform } from "../lib/mark-slow-hotkey";

/** Sidebar action that marks the moment slow from any screen. */
export function MarkSlowMenuItem() {
  const markSlow = useMarkSlow();
  const { isMobile, setOpenMobile } = useSidebar();
  const hotkey = markSlowHotkeyForPlatform();

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={{
          children: hotkey.tooltip,
          // Show the hotkey tooltip in both expanded and collapsed desktop
          // states so the shortcut stays discoverable without collapsing.
          hidden: isMobile,
        }}
        aria-keyshortcuts={hotkey.ariaKeyShortcuts}
        onClick={() => {
          markSlow();
          // The phone sheet covers the toast that confirms the marker.
          if (isMobile) setOpenMobile(false);
        }}
      >
        <Timer />
        <span>Mark slow</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
