import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ShellInlineFault, ShellLoadingState } from "@/app/shell-state";
import { Button } from "@/components/ui/button";

/** Error or loading shell while a settings query has not succeeded. */
export function settingsQueryPlaceholder<T>(
  query: UseQueryResult<T, Error>,
  loadingLabel: string,
): ReactNode | null {
  if (query.error) {
    return (
      <ShellInlineFault
        message={query.error.message}
        hint="Check the server, then reload."
        action={
          <Button
            variant="primary"
            disabled={query.isFetching}
            onClick={() => {
              void query.refetch();
            }}
          >
            Reload
          </Button>
        }
      />
    );
  }
  if (query.isLoading || query.data == null) {
    return <ShellLoadingState label={loadingLabel} />;
  }
  return null;
}
