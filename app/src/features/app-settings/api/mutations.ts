import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { request } from "@/lib/api/client";
import { agentsKeys } from "@/features/agents/api/keys";
import { issuesKeys } from "@/features/issues/api/keys";
import type {
  DiscriminatorCellWrite,
  DiscriminatorMatrixReset,
  DiscriminatorView,
} from "@server/discriminator";
import type {
  BackupPutBody,
  DecomposerModels,
  DecomposerSlot,
} from "@server/schemas";
import type { PinDeletion } from "@server/services/model-pin-writes";
import type { PinEditorCatalog, PinView } from "@server/services/model-pins";
import type { ReferenceCounts } from "@server/services/model-references";
import {
  backupKeys,
  decomposerModelKeys,
  discriminatorKeys,
  modelPinsKeys,
} from "./keys";
import type { ModelPinSave } from "../lib/pin-draft";
import { extractConflictReferences } from "../lib/pin-references";
import type { BackupResponse } from "./queries";

type SetDiscriminatorCellInput = Omit<DiscriminatorCellWrite, "filePath">;

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Request failed";
}

export function useSetDecomposerModel() {
  const qc = useQueryClient();
  return useMutation<
    DecomposerModels,
    Error,
    { slot: DecomposerSlot; modelId: string }
  >({
    mutationFn: ({ slot, modelId }) =>
      request<DecomposerModels>(
        `/api/decomposer-models/${encodeURIComponent(slot)}`,
        { method: "PUT", body: { modelId } },
      ),
    onError: (err) => toast.error(messageOf(err)),
    onSuccess: (data) => qc.setQueryData(decomposerModelKeys.current(), data),
  });
}

export function useUpdateBackup() {
  const qc = useQueryClient();
  return useMutation<BackupResponse, Error, BackupPutBody>({
    mutationFn: (body) =>
      request<BackupResponse>("/api/backup", { method: "PUT", body }),
    onError: (err) => toast.error(messageOf(err)),
    onSuccess: (data) => qc.setQueryData(backupKeys.current(), data),
  });
}

export function useSetDiscriminatorCell() {
  const qc = useQueryClient();
  return useMutation<DiscriminatorView, Error, SetDiscriminatorCellInput>({
    mutationFn: ({ matrix, row, column, value }) =>
      request<DiscriminatorView>(
        `/api/discriminator/${encodeURIComponent(matrix)}/${encodeURIComponent(row)}/${encodeURIComponent(column)}`,
        { method: "PUT", body: { value } },
      ),
    onError: (err) => toast.error(messageOf(err)),
    onSuccess: (data) => qc.setQueryData(discriminatorKeys.current(), data),
  });
}

type ResetDiscriminatorMatrixInput = Omit<DiscriminatorMatrixReset, "filePath">;

export function useResetDiscriminatorMatrix() {
  const qc = useQueryClient();
  return useMutation<DiscriminatorView, Error, ResetDiscriminatorMatrixInput>({
    mutationFn: ({ matrix }) =>
      request<DiscriminatorView>(
        `/api/discriminator/${encodeURIComponent(matrix)}/reset`,
        { method: "POST" },
      ),
    onError: (err) => toast.error(messageOf(err)),
    onSuccess: (data) => qc.setQueryData(discriminatorKeys.current(), data),
  });
}

export function useRefreshModelPinsCatalog() {
  const qc = useQueryClient();
  return useMutation<PinEditorCatalog, Error, void>({
    mutationFn: () =>
      request<PinEditorCatalog>("/api/model-pins/catalog/refresh", {
        method: "POST",
      }),
    onError: (err) => toast.error(messageOf(err)),
    onSuccess: (catalog) => {
      qc.setQueryData(modelPinsKeys.catalog(), catalog);
      return qc.invalidateQueries({ queryKey: modelPinsKeys.list() });
    },
  });
}

/**
 * Create a settings pin, edit one, or write a built-in's override. The caller
 * shows a refusal; there is no toast.
 */
export function useSaveModelPin() {
  const qc = useQueryClient();
  return useMutation<PinView, Error, ModelPinSave>({
    mutationFn: (save) =>
      save.mode === "create"
        ? request<PinView>("/api/model-pins", {
            method: "POST",
            body: save.body,
          })
        : request<PinView>(`/api/model-pins/${encodeURIComponent(save.id)}`, {
            method: "PATCH",
            body: save.patch,
          }),
    onSuccess: () => qc.invalidateQueries({ queryKey: modelPinsKeys.list() }),
  });
}

export function useResetBuiltInPinOverride() {
  const qc = useQueryClient();
  return useMutation<PinView, Error, string>({
    mutationFn: (id) =>
      request<PinView>(`/api/model-pins/${encodeURIComponent(id)}/override`, {
        method: "DELETE",
      }),
    onError: (err) => toast.error(messageOf(err)),
    onSuccess: () => qc.invalidateQueries({ queryKey: modelPinsKeys.list() }),
  });
}

export type DeleteModelPinInput = {
  id: string;
  replacement?: string;
};

const REWRITE_INVALIDATIONS: readonly {
  when: (rewritten: ReferenceCounts) => boolean;
  queryKey: readonly unknown[];
}[] = [
  {
    when: (r) => r.decomposerSlots > 0,
    queryKey: decomposerModelKeys.current(),
  },
  {
    when: (r) => r.mappingCells > 0,
    queryKey: discriminatorKeys.current(),
  },
  {
    when: (r) => r.taskModel > 0 || r.effortStakeholder > 0,
    queryKey: issuesKeys.all,
  },
  {
    when: (r) => r.conversations > 0,
    queryKey: agentsKeys.conversationsPrefix(),
  },
];

function invalidateQueriesAfterPinDeletion(
  qc: QueryClient,
  rewritten: ReferenceCounts,
): Promise<unknown> {
  const keys: (readonly unknown[])[] = [modelPinsKeys.list()];
  for (const entry of REWRITE_INVALIDATIONS) {
    if (entry.when(rewritten)) keys.push(entry.queryKey);
  }
  return Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey })));
}

/**
 * Delete a settings pin, optionally rewriting every reference to `replacement`.
 * The caller shows a refusal in the dialog; there is no toast.
 */
export function useDeleteModelPin() {
  const qc = useQueryClient();
  return useMutation<PinDeletion, Error, DeleteModelPinInput>({
    mutationFn: ({ id, replacement }) =>
      request<PinDeletion>(`/api/model-pins/${encodeURIComponent(id)}`, {
        method: "DELETE",
        body: replacement !== undefined ? { replacement } : {},
      }),
    onError: (err, { id }) => {
      const refs = extractConflictReferences(err);
      if (refs) {
        qc.setQueryData(modelPinsKeys.references(id), refs);
      }
    },
    onSuccess: (result) =>
      invalidateQueriesAfterPinDeletion(qc, result.rewritten),
  });
}
