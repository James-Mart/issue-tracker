import { lazy, type ComponentType } from "react";
import { createRoutesFromElements, matchRoutes, Route } from "react-router-dom";
import {
  LegacyPipelineRedirect,
  LegacyPipelineRunRedirect,
  LegacyPipelineRunsRedirect,
} from "@/features/pipeline/pipeline-legacy-redirects";
import { LegacyProjectHomeRedirect } from "@/features/issues/issues-legacy-redirects";
import { awaitedByInteraction } from "@/lib/trace/interactions";

/** A code-split page. The interaction that first opens it waits for its chunk. */
function lazyPage<Page extends ComponentType>(load: () => Promise<{ default: Page }>) {
  return lazy(() => awaitedByInteraction("page chunk", load()));
}

const CockpitPage = lazyPage(() =>
  import("@/features/issues/components/cockpit-page").then((m) => ({
    default: m.CockpitPage,
  })),
);
const AgentsPage = lazyPage(() =>
  import("@/features/agents/components/agents-page").then((m) => ({
    default: m.AgentsPage,
  })),
);
const CapabilityCatalogPage = lazyPage(() =>
  import("@/features/agents/components/capability-catalog-page").then((m) => ({
    default: m.CapabilityCatalogPage,
  })),
);
const PipelinePage = lazyPage(() =>
  import("@/features/pipeline/components/pipeline-page").then((m) => ({
    default: m.PipelinePage,
  })),
);
const IssueDetailPage = lazyPage(() =>
  import("@/features/issues/components/issue-detail-page").then((m) => ({
    default: m.IssueDetailPage,
  })),
);
const StoryReviewPage = lazyPage(() =>
  import("@/features/reviews/components/story-review-page").then((m) => ({
    default: m.StoryReviewPage,
  })),
);
const AppSettingsPage = lazyPage(() =>
  import("@/features/app-settings/components/app-settings-page").then((m) => ({
    default: m.AppSettingsPage,
  })),
);
const PerformancePage = lazyPage(() =>
  import("@/features/performance/components/performance-page").then((m) => ({
    default: m.PerformancePage,
  })),
);

export const APP_ROUTES = createRoutesFromElements(
  <>
    <Route path="/" element={<CockpitPage />} />
    <Route path="/chat" element={<AgentsPage />} />
    <Route path="/chat/:conversationId" element={<AgentsPage />} />
    <Route path="/agents" element={<CapabilityCatalogPage />} />
    <Route path="/agents/compare" element={<CapabilityCatalogPage />} />
    <Route
      path="/agents/profiles/:profileId"
      element={<CapabilityCatalogPage />}
    />
    <Route
      path="/agents/roles/:roleId"
      element={<CapabilityCatalogPage />}
    />
    <Route path="/pipelines" element={<PipelinePage />} />
    <Route
      path="/pipeline/runs/:conversationId"
      element={<LegacyPipelineRunRedirect />}
    />
    <Route path="/runs/:conversationId" element={<LegacyPipelineRunRedirect />} />
    <Route
      path="/pipeline/runs"
      element={<LegacyPipelineRunsRedirect />}
    />
    <Route path="/runs" element={<LegacyPipelineRunsRedirect />} />
    <Route path="/pipeline" element={<LegacyPipelineRedirect />} />
    <Route path="/performance" element={<PerformancePage />} />
    <Route path="/settings" element={<AppSettingsPage />} />
    <Route
      path="/projects/:projectId"
      element={<LegacyProjectHomeRedirect />}
    />
    <Route
      path="/projects/:projectId/issues/:id"
      element={<IssueDetailPage />}
    />
    <Route
      path="/projects/:projectId/review"
      element={<LegacyProjectHomeRedirect />}
    />
    <Route
      path="/projects/:projectId/review/issues/:id"
      element={<StoryReviewPage />}
    />
  </>,
);

/** The pattern of the route that renders `pathname`, e.g. `/projects/:projectId`. */
export function routePatternOf(pathname: string): string {
  return matchRoutes(APP_ROUTES, pathname)?.at(-1)?.route.path ?? "(no route)";
}
