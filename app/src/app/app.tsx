import { useRoutes } from "react-router-dom";
import { Suspense, useEffect } from "react";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { PageShell } from "@/components/page-shell";
import { ShellLoadingState } from "@/app/shell-state";
import { NewIssueDialog } from "@/features/issues/components/new-issue-dialog";
import { DeleteIssueDialog } from "@/features/issues/components/delete-issue-dialog";
import { ProjectSidebar } from "@/features/issues/components/project-sidebar";
import { ProjectDialog } from "@/features/issues/components/project-dialog";
import { TopBar } from "@/features/issues/components/top-bar";
import { useProjectPrSync } from "@/features/issues/api/pr-sync-live";
import { useIssueEvents } from "@/features/issues/hooks/use-issue-events";
import { APP_ROUTES } from "@/app/routes";
import { useCursorServiceNotices } from "@/app/use-cursor-service-notices";
import { useMarkSlowHotkey } from "@/features/performance/hooks/use-mark-slow-hotkey";
import { noteSidebarClose, passOverSidebarOpen } from "@/lib/trace/interactions";

const LEGACY_SELECTED_PROJECT_KEY = "issue-tracker.selectedProject";

export function App() {
  useIssueEvents();
  useProjectPrSync();
  useCursorServiceNotices();
  useMarkSlowHotkey();
  const routes = useRoutes(APP_ROUTES);
  useEffect(() => {
    localStorage.removeItem(LEGACY_SELECTED_PROJECT_KEY);
  }, []);

  return (
    // Opening the sidebar reaches for Mark slow, and so does the click that
    // collapsed it once you open it again. A marker attaches to the
    // interaction before those. A close on its own stays eligible.
    <SidebarProvider onOpening={passOverSidebarOpen} onClosing={noteSidebarClose}>
      <ProjectSidebar />
      <SidebarInset>
        <TopBar />
        <Suspense
          fallback={
            <PageShell>
              <ShellLoadingState label="Loading page…" />
            </PageShell>
          }
        >
          {routes}
        </Suspense>
      </SidebarInset>
      <NewIssueDialog />
      <DeleteIssueDialog />
      <ProjectDialog />
    </SidebarProvider>
  );
}
