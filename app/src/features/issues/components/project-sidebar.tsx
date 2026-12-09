import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  AGENTS_CATALOG_PATH,
  CHAT_PATH,
  isAgentsCatalogPath,
  isChatAreaPath,
} from "@/features/agents/lib/links";
import { MarkSlowMenuItem } from "@/features/performance/components/mark-slow-menu-item";
import {
  Bot,
  ChevronRight,
  FolderKanban,
  Gauge,
  LayoutDashboard,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings,
  Trash2,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { projectAvatarFromId } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils/cn";
import { useIssuesQuery } from "../api/queries";
import { useRouteProjectId } from "../hooks/use-route-project-id";
import { useIssueUiStore } from "../store/use-issue-ui-store";
import { listProjects } from "../lib/build-tree";
import { projectPath } from "../lib/links";
import { projectHomePeerHref } from "../lib/project-home";
import {
  readSidebarProjectsSectionOpen,
  writeSidebarProjectsSectionOpen,
} from "../lib/sidebar-projects-section";

function NavItem({
  to,
  isActive,
  tooltip,
  label,
  icon: Icon,
  glyph,
  children,
}: {
  to: string;
  isActive: boolean;
  tooltip: string;
  label: string;
  icon?: LucideIcon;
  glyph?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={isActive} tooltip={tooltip}>
        <Link to={to}>
          {glyph ?? (Icon ? <Icon /> : null)}
          <span>{label}</span>
        </Link>
      </SidebarMenuButton>
      {children}
    </SidebarMenuItem>
  );
}

function ProjectNavGlyph({
  projectId,
  title,
}: {
  projectId: string;
  title: string;
}) {
  const { initials, colorClass } = projectAvatarFromId(projectId, title);

  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-full font-mono text-[9px] font-semibold leading-none",
        colorClass,
      )}
    >
      {initials}
    </span>
  );
}

/**
 * On mobile the sidebar lives in an off-canvas sheet that covers the page, so any
 * navigation out of it has to hand the screen back to the destination. Keyed on
 * the location `key` rather than the pathname so re-tapping the current route
 * dismisses the sheet too.
 */
function useDismissMobileSidebarOnNavigate(locationKey: string) {
  const { isMobile, setOpenMobile } = useSidebar();

  useEffect(() => {
    if (isMobile) setOpenMobile(false);
  }, [locationKey, isMobile, setOpenMobile]);
}

export function ProjectSidebar() {
  const navigate = useNavigate();
  const { pathname, key: locationKey } = useLocation();
  const selectedProjectId = useRouteProjectId();
  const { state: sidebarState } = useSidebar();
  useDismissMobileSidebarOnNavigate(locationKey);
  const { data } = useIssuesQuery();
  const openProjectDialog = useIssueUiStore((s) => s.openProjectDialog);
  const requestDelete = useIssueUiStore((s) => s.requestDelete);
  const [projectsSectionOpen, setProjectsSectionOpen] = useState(
    readSidebarProjectsSectionOpen,
  );

  const projects = useMemo(
    () => listProjects(data?.issues ?? []),
    [data?.issues],
  );

  const isCockpit = pathname === "/";
  const isChat = isChatAreaPath(pathname);
  const isAgents = isAgentsCatalogPath(pathname);
  const isPipelines =
    pathname === "/pipelines" || pathname.startsWith("/pipelines/");
  const isPerformance =
    pathname === "/performance" || pathname.startsWith("/performance/");
  const isSettings =
    pathname === "/settings" || pathname.startsWith("/settings/");
  const showProjectRows =
    sidebarState === "collapsed" || projectsSectionOpen;

  const toggleProjectsSection = () => {
    setProjectsSectionOpen((open) => {
      const next = !open;
      writeSidebarProjectsSectionOpen(next);
      return next;
    });
  };

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <Link
          to="/"
          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none ring-sidebar-ring transition-colors hover:text-foreground focus-visible:ring-2 touch:min-h-11"
        >
          <FolderKanban className="h-5 w-5 shrink-0 text-primary" />
          <span className="truncate font-semibold group-data-[collapsible=icon]:hidden">
            Issue Tracker
          </span>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <NavItem
              to="/"
              isActive={isCockpit}
              tooltip="Cockpit"
              label="Cockpit"
              icon={LayoutDashboard}
            />
            <NavItem
              to={CHAT_PATH}
              isActive={isChat}
              tooltip="Chat"
              label="Chat"
              icon={MessageSquare}
            />
            <NavItem
              to={AGENTS_CATALOG_PATH}
              isActive={isAgents}
              tooltip="Agents"
              label="Agents"
              icon={Bot}
            />
            <NavItem
              to="/pipelines"
              isActive={isPipelines}
              tooltip="Pipelines"
              label="Pipelines"
              icon={Workflow}
            />
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel className="gap-1 pr-8">
            <button
              type="button"
              aria-expanded={projectsSectionOpen}
              aria-label={
                projectsSectionOpen
                  ? "Collapse Projects section"
                  : "Expand Projects section"
              }
              data-testid="projects-section-toggle"
              onClick={toggleProjectsSection}
              className="flex size-5 shrink-0 items-center justify-center rounded-md text-sidebar-foreground/70 outline-none ring-sidebar-ring transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 group-data-[collapsible=icon]:hidden"
            >
              <ChevronRight
                className={cn(
                  "size-3.5 motion-safe:transition-transform",
                  projectsSectionOpen && "rotate-90",
                )}
              />
            </button>
            <span>Projects</span>
          </SidebarGroupLabel>
          <SidebarGroupAction
            title="New project"
            className="touch:h-11 touch:w-11"
            onClick={() => openProjectDialog()}
          >
            <Plus />
            <span className="sr-only">New project</span>
          </SidebarGroupAction>
          {showProjectRows ? (
            <SidebarGroupContent>
              <SidebarMenu>
                {projects.length === 0 ? (
                  <p className="px-2 py-1.5 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
                    Create a project.
                  </p>
                ) : (
                  projects.map((project) => (
                    <NavItem
                      key={project.id}
                      to={projectPath(project.id)}
                      isActive={project.id === selectedProjectId}
                      tooltip={project.title}
                      label={project.title}
                      glyph={
                        <ProjectNavGlyph
                          projectId={project.id}
                          title={project.title}
                        />
                      }
                    >
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <SidebarMenuAction showOnHover>
                            <MoreHorizontal />
                            <span className="sr-only">Project actions</span>
                          </SidebarMenuAction>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent side="right" align="start">
                          <DropdownMenuItem
                            onClick={() =>
                              navigate(projectHomePeerHref(project.id, "overview"))
                            }
                          >
                            <FolderKanban className="h-4 w-4" />
                            Open
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() =>
                              openProjectDialog({
                                id: project.id,
                                title: project.title,
                              })
                            }
                          >
                            <Pencil className="h-4 w-4" />
                            Rename
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onClick={() => requestDelete(project.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </NavItem>
                  ))
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          ) : null}
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <NavItem
            to="/performance"
            isActive={isPerformance}
            tooltip="Performance"
            label="Performance"
            icon={Gauge}
          />
          <MarkSlowMenuItem />
          <NavItem
            to="/settings"
            isActive={isSettings}
            tooltip="Settings"
            label="Settings"
            icon={Settings}
          />
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
