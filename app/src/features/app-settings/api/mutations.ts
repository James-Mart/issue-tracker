import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { request } from "@/lib/api/client";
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
import type { PinEditorCatalog, PinView } from "@server/services/model-pins";
import {
  backupKeys,
  decomposerModelKeys,
  discriminatorKeys,
  modelPinsKeys,
} from "./keys";
import type { ModelPinSave } from "../lib/pin-draft";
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
