import { Navigate, useLocation } from "react-router-dom";

export function LegacyPipelineRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/pipelines${search}`} replace />;
}

export function LegacyPipelineRunsRedirect() {
  return <Navigate to="/pipelines" replace />;
}

/**
 * A bookmarked run URL does not name the Effort that now owns the run, so it
 * cannot reopen that stage row. The run is opened from the Effort page.
 */
export function LegacyPipelineRunRedirect() {
  return <Navigate to="/pipelines" replace />;
}
