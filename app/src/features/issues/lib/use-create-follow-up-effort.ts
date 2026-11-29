import { useLocation, useNavigate } from "react-router-dom";
import { useCreateEffort } from "../api/mutations";
import {
  type IssueBackLocationState,
  issueBackNavigateState,
} from "./issue-back";
import { issuePath } from "./links";

/** Create an Effort in the Project, then navigate to it with issue-back state. */
export function useCreateFollowUpEffort(projectId: string) {
  const navigate = useNavigate();
  const location = useLocation();
  const createEffort = useCreateEffort();

  const createFollowUpEffort = async (title: string) => {
    const created = await createEffort.mutateAsync({
      title,
      partOf: projectId,
    });
    const navigateState = issueBackNavigateState(
      location.pathname,
      location.search,
      (location.state as IssueBackLocationState | null)?.issueBackStack,
    );
    navigate(
      issuePath(projectId, created.id),
      navigateState ? { state: navigateState } : undefined,
    );
  };

  return {
    createFollowUpEffort,
    isPending: createEffort.isPending,
  };
}
