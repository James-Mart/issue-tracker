import type { ReviewWorkbenchTab } from "./workbench-tabs";

export function reviewIssuePath(
  projectId: string,
  reviewId: string,
  tab?: ReviewWorkbenchTab,
): string {
  const path = `/projects/${encodeURIComponent(projectId)}/review/issues/${encodeURIComponent(reviewId)}`;
  return tab === undefined ? path : `${path}?tab=${tab}`;
}
