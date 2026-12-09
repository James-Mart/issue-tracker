import { Timer } from "lucide-react";
import {
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useMarkSlow } from "../api/mutations";

/** Sidebar action that marks the moment slow from any screen. */
export function MarkSlowMenuItem() {
  const markSlow = useMarkSlow();
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip="Mark slow"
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
