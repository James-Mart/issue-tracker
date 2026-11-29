import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { Attachment } from "@server/services/attachments";
import { request } from "@/lib/api/client";
import { ApiError } from "@/lib/api/errors";
import { validationApiPath } from "../lib/attachments";
import { issuesKeys } from "./keys";

export function useValidationCapturesQuery(
  id: string,
): UseQueryResult<Attachment[], Error> {
  return useQuery({
    queryKey: issuesKeys.validation(id),
    queryFn: () => request<Attachment[]>(validationApiPath(id)),
    enabled: Boolean(id),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}
