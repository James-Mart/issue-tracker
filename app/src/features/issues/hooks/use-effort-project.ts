import { useIssuesQuery } from "../api/queries";

/** The Effort's parent Project, once the issues list includes it. */
export function useEffortProject(projectId: string) {
  const { data } = useIssuesQuery();
  const project = data?.issues.find((issue) => issue.id === projectId);
  return project?.kind === "project" ? project : undefined;
}
