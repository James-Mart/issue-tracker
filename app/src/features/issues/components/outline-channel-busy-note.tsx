import { Link } from "react-router-dom";
import { effortStagePath } from "../lib/links";

/**
 * The one busy reason on an idle decomposition channel: a planning run is
 * live. The run name opens the Outline stage.
 */
export function OutlineChannelBusyNote({
  projectId,
  issueId,
  runTitle,
}: {
  projectId: string;
  issueId: string;
  runTitle: string;
}) {
  return (
    <p
      data-testid="outline-channel-busy"
      className="shrink-0 border-t border-border px-4 py-2 text-sm text-muted-foreground"
    >
      Composer paused while planning run{" "}
      <Link
        to={effortStagePath(projectId, issueId, "outline")}
        className="text-primary hover:underline"
      >
        {runTitle}
      </Link>{" "}
      is live on this effort.
    </p>
  );
}
